import { randomUUID } from 'node:crypto';
import { isPluginEventName, type PluginEventEnvelope } from '@guyantools/plugin-sdk';
import type {
  PluginWorkflowApi,
  WorkflowDefinition,
  WorkflowData,
  WorkflowRun,
} from '@/contracts/plugin_workflow';
import {
  check,
  compileWorkflow,
  inputValues,
  jsonSize,
  mapValues,
  validateWorkflow,
  WorkflowError,
  type Scope,
} from './graph';
import { execute, errorCode, type Execution } from './execute';
import type { WorkflowEngineOptions } from './host';
import type { WorkflowState } from './store';
export { validateWorkflow } from './graph';
export * from './store';
export type * from './host';

const maxHistory = 100;
const maxConcurrent = 4;
interface Running {
  controller: AbortController;
  run: WorkflowRun;
  done: Promise<void>;
}

export class WorkflowEngine implements PluginWorkflowApi {
  private state?: WorkflowState;
  private tail = Promise.resolve();
  private closed = false;
  private readonly active = new Map<string, Running>();
  private readonly outputs = new Map<string, WorkflowData>();
  private readonly seen = new Set<string>();
  constructor(private readonly host: WorkflowEngineOptions) {}

  // Serialize the read-modify-save portion only. Slow plugin invocations must never
  // hold the storage queue or prevent cancellation or status queries.
  private serial<T>(work: (state: WorkflowState) => T | Promise<T>): Promise<T> {
    const result = this.tail.then(async () => {
      if (!this.state) {
        const data = (await this.host.store.load()) ?? { version: 1, definitions: [], runs: [] };
        check(
          data.version === 1 && Array.isArray(data.definitions) && Array.isArray(data.runs),
          'INVALID_STORE'
        );
        data.definitions.forEach(compileWorkflow);
        let changed = false;
        for (const run of data.runs) {
          if (run.status !== 'running') continue;
          changed = true;
          run.status = 'failed';
          run.error = 'INTERRUPTED';
          run.finishedAt = Date.now();
          for (const step of run.nodes)
            if (step.status === 'running') {
              step.status = 'failed';
              step.error = 'INTERRUPTED';
              step.finishedAt = run.finishedAt;
            }
        }
        if (changed) await this.host.store.save(data);
        this.state = data;
      }
      return work(this.state);
    });
    this.tail = result.then(
      () => {},
      () => {}
    );
    return result;
  }
  private async commit(next: WorkflowState) {
    await this.host.store.save(next);
    this.state = next;
  }
  private open() {
    check(!this.closed, 'ENGINE_CLOSED');
  }
  async validate(definition: WorkflowDefinition) {
    return validateWorkflow(definition);
  }
  async listDefinitions() {
    return this.serial((s) => structuredClone(s.definitions));
  }
  async saveDefinition(definition: WorkflowDefinition) {
    compileWorkflow(definition);
    const copy = structuredClone(definition);
    return this.serial(async (state) => {
      this.open();
      const definitions = [copy, ...state.definitions.filter((d) => d.id !== copy.id)];
      check(definitions.length <= 100, 'DEFINITION_BUDGET');
      await this.commit({ ...state, definitions });
      this.abortDefinition(copy.id);
      return structuredClone(copy);
    });
  }
  async deleteDefinition(id: string) {
    return this.serial(async (state) => {
      this.open();
      const definitions = state.definitions.filter((d) => d.id !== id);
      if (definitions.length === state.definitions.length) return false;
      await this.commit({ ...state, definitions });
      this.abortDefinition(id);
      return true;
    });
  }
  private abortDefinition(id: string) {
    for (const { run, controller } of this.active.values())
      if (run.workflowId === id) controller.abort(new WorkflowError('CANCELLED'));
  }
  async listRuns(workflowId?: string) {
    return this.serial((s) =>
      structuredClone(
        s.runs
          .filter((r) => workflowId === undefined || r.workflowId === workflowId)
          .map((r) => this.active.get(r.id)?.run ?? r)
      )
    );
  }
  async getRun(id: string) {
    return this.serial((state) => {
      const run = this.active.get(id)?.run ?? state.runs.find((r) => r.id === id);
      if (!run) return;
      const outputs = this.outputs.get(id);
      return structuredClone(outputs ? { ...run, outputs } : run);
    });
  }
  async cancel(id: string) {
    const task = this.active.get(id);
    if (!task || task.run.status !== 'running' || task.controller.signal.aborted) return false;
    task.controller.abort(new WorkflowError('CANCELLED'));
    return true;
  }
  async run(id: string, inputs: WorkflowData = {}) {
    const provided = structuredClone(inputs);
    return this.serial((state) => {
      const d = state.definitions.find((d) => d.id === id);
      check(d?.enabled, 'WORKFLOW_DISABLED');
      return this.start(state, d, 'manual', provided);
    });
  }
  async trial(definition: WorkflowDefinition, inputs: WorkflowData = {}) {
    const draft = structuredClone(definition),
      provided = structuredClone(inputs);
    return this.serial((state) => this.start(state, draft, 'trial', provided));
  }
  /** Only the main process passes normalized event envelopes. Never expose this via IPC. */
  async handleEvent(event: PluginEventEnvelope): Promise<string[]> {
    if (
      this.closed ||
      !isPluginEventName(event.name) ||
      !event.id ||
      (event.workspaceKey &&
        this.host.workspaceKey &&
        event.workspaceKey !== this.host.workspaceKey)
    )
      return [];
    const envelope = structuredClone(event);
    jsonSize(envelope.data);
    return this.serial(async (initial) => {
      if (this.closed) return [];
      const ids: string[] = [];
      for (const d of initial.definitions) {
        if (!d.enabled || d.trigger.type !== 'event' || d.trigger.event !== envelope.name) continue;
        const key = JSON.stringify([d.id, envelope.correlationId ?? envelope.id]);
        if (this.seen.has(key) || this.active.size >= maxConcurrent || this.busy(d.id)) continue;
        this.seen.add(key);
        if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value!);
        try {
          const supplied = mapValues(
            d.trigger.inputs,
            { input: {}, nodes: {}, event: envelope },
            true
          );
          ids.push(await this.start(this.state!, d, 'event', supplied, envelope));
        } catch (error) {
          this.host.onError?.(errorCode(error));
        }
      }
      return ids;
    });
  }
  private busy(workflowId: string) {
    return [...this.active.values()].some(({ run }) => run.workflowId === workflowId);
  }
  private async start(
    state: WorkflowState,
    definition: WorkflowDefinition,
    mode: WorkflowRun['mode'],
    provided: WorkflowData,
    event?: PluginEventEnvelope
  ) {
    this.open();
    check(this.active.size < maxConcurrent && !this.busy(definition.id), 'WORKFLOW_BUSY');
    const plan = compileWorkflow(definition);
    const scope: Scope = { input: inputValues(definition, provided), nodes: {}, event };
    const run: WorkflowRun = {
      id: randomUUID(),
      workflowId: definition.id,
      name: definition.name,
      mode,
      status: 'running',
      nodes: [],
      startedAt: Date.now(),
    };
    const runs = [structuredClone(run), ...state.runs];
    if (runs.length > maxHistory) {
      const index = runs.findLastIndex((item) => item.status !== 'running');
      if (index >= 0) runs.splice(index, 1);
    }
    await this.commit({ ...state, runs });
    const controller = new AbortController();
    const ctx: Execution = {
      definition,
      scope,
      plan,
      run,
      host: this.host,
      signal: controller.signal,
      eventName: event?.name,
      checkpoint: () => this.checkpoint(run),
    };
    const task: Running = { controller, run, done: Promise.resolve() };
    this.active.set(run.id, task);
    if (this.closed) controller.abort(new WorkflowError('CANCELLED'));
    task.done = this.finish(ctx, controller);
    return run.id;
  }
  private checkpoint(run: WorkflowRun) {
    const snapshot = structuredClone(run);
    return this.serial(async (state) => {
      const next = { ...state, runs: state.runs.map((r) => (r.id === snapshot.id ? snapshot : r)) };
      try {
        await this.commit(next);
      } catch {
        // A completed operation must not look active forever if its final disk write failed.
        // Keep its outcome for polling and include it in the next successful snapshot.
        if (snapshot.finishedAt !== undefined) {
          if (snapshot.status === 'succeeded') snapshot.status = 'partial';
          snapshot.error ??= 'RUN_SAVE_FAILED';
          this.state = next;
        }
        throw new WorkflowError('RUN_SAVE_FAILED');
      }
    });
  }
  private async finish(ctx: Execution, controller: AbortController) {
    const { run, signal, definition } = ctx;
    const timer = setTimeout(
      () => controller.abort(new WorkflowError('RUN_TIMEOUT')),
      definition.timeoutMs ?? 60000
    );
    try {
      const outputs = await execute(ctx);
      signal.throwIfAborted();
      run.status = run.nodes.some((n) => n.status === 'failed' || n.status === 'timed-out')
        ? 'partial'
        : 'succeeded';
      if (!this.closed && run.mode !== 'event') {
        this.outputs.set(run.id, outputs);
        if (this.outputs.size > 20) this.outputs.delete(this.outputs.keys().next().value!);
      }
    } catch (error) {
      run.error = errorCode(signal.aborted ? signal.reason : error);
      run.status =
        run.error === 'CANCELLED'
          ? 'cancelled'
          : run.error.endsWith('TIMEOUT')
            ? 'timed-out'
            : 'failed';
    } finally {
      clearTimeout(timer);
      run.finishedAt = Date.now();
      try {
        await this.checkpoint(run);
      } catch {
        this.host.onError?.('RUN_SAVE_FAILED');
      } finally {
        this.active.delete(run.id);
      }
    }
  }
  async dispose() {
    this.closed = true;
    for (const task of this.active.values()) task.controller.abort(new WorkflowError('CANCELLED'));
    await this.tail;
    await Promise.all([...this.active.values()].map((t) => t.done));
    this.seen.clear();
    this.outputs.clear();
  }
}
