import type { PluginEventName } from '@guyantools/plugin-sdk';
import type {
  WorkflowData,
  WorkflowDefinition,
  WorkflowNode,
  WorkflowNodeRun,
  WorkflowRun,
  WorkflowValue,
} from '@/contracts/plugin_workflow';
import {
  check,
  evaluate,
  jsonSize,
  mapValues,
  resolve,
  WorkflowError,
  type Plan,
  type Scope,
} from './graph';
import type { WorkflowEngineOptions, WorkflowInvocation } from './host';

export interface Execution {
  run: WorkflowRun;
  definition: WorkflowDefinition;
  plan: Plan;
  scope: Scope;
  host: WorkflowEngineOptions;
  signal: AbortSignal;
  eventName?: PluginEventName;
  checkpoint(): Promise<void>;
}

// Stop waiting even if a provider ignores the signal. Check again after each
// asynchronous policy decision so a delayed confirmation cannot resume a cancelled run.
async function bounded<T>(signal: AbortSignal, perform: () => T | Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let abort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    const result = await Promise.race([cancelled, perform()]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener('abort', abort!);
  }
}

async function invoke(
  ctx: Execution,
  node: WorkflowNode,
  step: WorkflowNodeRun,
  payload: WorkflowData
): Promise<WorkflowValue> {
  const { host, run } = ctx;
  const control = new AbortController();
  const abort = () => control.abort(ctx.signal.reason);
  ctx.signal.throwIfAborted();
  ctx.signal.addEventListener('abort', abort, { once: true });
  const signal = control.signal;
  const timer = setTimeout(
    () => control.abort(new WorkflowError('NODE_TIMEOUT')),
    node.timeoutMs ?? 30000
  );
  try {
    const request: WorkflowInvocation = {
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: node.id,
      mode: run.mode,
      type: node.type === 'command' ? 'command' : 'capability',
      pluginId: node.pluginId!,
      commandId: node.commandId,
      capabilityId: node.capabilityId,
      operation: node.operation,
      payload,
      eventName: ctx.eventName,
      signal,
      attempt: 1,
    };
    if (node.write) {
      const target = resolve(node.write.target, ctx.scope);
      check(
        typeof target === 'string' &&
          target.trim() &&
          target.length <= 1024 &&
          !Array.from(target).some((ch) => ch.charCodeAt(0) < 32),
        'INVALID_TARGET'
      );
      request.write = { target, conflict: node.write.conflict };
    }
    const authorize = async () => {
      const access = await bounded(signal, () => host.authorize(request));
      check(
        access?.automation === true &&
          access.authorized === true &&
          typeof access.writes === 'boolean',
        'NOT_AUTHORIZED'
      );
      check(!access.writes || request.write, 'WRITE_TARGET_REQUIRED');
      check(request.attempt === 1 || access.idempotent === true, 'RETRY_NOT_ALLOWED');
      return access;
    };
    for (;;) {
      step.attempts = request.attempt;
      // Persist the attempted node before calling external code, including each retry.
      await ctx.checkpoint();
      let access = await authorize();
      if (request.write) {
        check(
          host.confirmWrite && (await bounded(signal, () => host.confirmWrite!(request))) === true,
          'WRITE_DECLINED'
        );
        access = await authorize();
      }
      try {
        // Give the host a fresh payload for each attempt, independent of previous mutations.
        const value = await bounded(signal, () =>
          host.invoke({ ...request, payload: structuredClone(payload) })
        );
        return (value === undefined ? null : value) as WorkflowValue;
      } catch {
        signal.throwIfAborted();
        check(
          request.attempt <= (node.retries ?? 0) && access.idempotent === true,
          'INVOCATION_FAILED'
        );
        request.attempt++;
      }
    }
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', abort);
  }
}

export function errorCode(error: unknown) {
  return error instanceof WorkflowError ? error.message : 'WORKFLOW_FAILED';
}

export async function execute(ctx: Execution): Promise<WorkflowData> {
  const { plan, run, scope, signal } = ctx;
  const blocked = new Set<string>();
  let bytes = 0;
  for (const id of plan.order) {
    signal.throwIfAborted();
    const node = plan.nodes.get(id)!;
    const step: WorkflowNodeRun = {
      nodeId: id,
      status: 'running',
      attempts: 0,
      startedAt: Date.now(),
    };
    run.nodes.push(step);
    try {
      if ([...plan.dependencies.get(id)!].some((dep) => blocked.has(dep))) {
        blocked.add(id);
        step.status = 'skipped';
        continue;
      }
      const matches = !node.when || evaluate(node.when, scope);
      if (!matches) {
        blocked.add(id);
        if (node.type !== 'condition') {
          step.status = 'skipped';
          continue;
        }
      }
      let value: WorkflowValue;
      if (node.type === 'condition') value = matches;
      else {
        const payload = mapValues(node.inputs, scope);
        value = node.type === 'map' ? payload : await invoke(ctx, node, step, payload);
      }
      signal.throwIfAborted();
      bytes += jsonSize(value);
      check(bytes <= 1048576, 'RUN_DATA_BUDGET');
      scope.nodes[id] = structuredClone(value);
      step.status = 'succeeded';
    } catch (error) {
      step.error = errorCode(signal.aborted ? signal.reason : error);
      step.status =
        step.error === 'CANCELLED'
          ? 'cancelled'
          : step.error.endsWith('TIMEOUT')
            ? 'timed-out'
            : 'failed';
      blocked.add(id);
      if (signal.aborted || step.error === 'RUN_DATA_BUDGET' || node.onError !== 'continue')
        throw error;
    } finally {
      step.finishedAt = Date.now();
    }
    await ctx.checkpoint();
  }
  signal.throwIfAborted();
  return mapValues(ctx.definition.outputs, scope, true);
}
