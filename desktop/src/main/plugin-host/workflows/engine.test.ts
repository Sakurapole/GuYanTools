import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, describe, vi, afterEach } from 'vitest';
import type { WorkflowDefinition, WorkflowNode, WorkflowRun } from '@/contracts/plugin_workflow';
import {
  WorkflowEngine,
  FileWorkflowStore,
  type WorkflowEngineOptions,
  type WorkflowState,
  type WorkflowInvocation,
} from './index';
import download from '../../../../../examples/workflows/download-video.json';
import screenshot from '../../../../../examples/workflows/screenshot-knowledge.json';
import files from '../../../../../examples/workflows/classify-files.json';
const node: WorkflowNode = { type: 'command', pluginId: 'demo', commandId: 'demo.run', id: 'run' };
const definition: WorkflowDefinition = {
  version: 1,
  id: 'demo',
  enabled: true,
  name: 'Demo',
  trigger: { type: 'manual' },
  nodes: [node],
  outputs: { value: { ref: 'nodes.run' } },
};
const granted = { automation: true, authorized: true, writes: false, idempotent: true };
const event = {
  id: 'download-event',
  name: 'downloads.completed' as const,
  workspaceKey: 'user',
  timestamp: 1,
  data: { downloadId: 'd1' },
};
const engines: WorkflowEngine[] = [];
function setup(patch: Partial<WorkflowEngineOptions> = {}) {
  let state: WorkflowState | undefined;
  const store = {
    load: async () => state,
    save: async (next: WorkflowState) => {
      state = structuredClone(next);
    },
  };
  const authorize = vi.fn((request: WorkflowInvocation) => ({
    ...granted,
    writes: ['save', 'move'].includes(request.nodeId),
  }));
  const confirmWrite = vi.fn(async (_request: WorkflowInvocation) => true);
  const invoke = vi.fn(async (request: WorkflowInvocation): Promise<unknown> => {
    switch (request.nodeId) {
      case 'inspect':
        return { grantId: 'source', destinationGrant: 'target', mimeType: 'video/mp4' };
      case 'transcode':
        return { grantId: 'mp4' };
      case 'thumbnail':
        return { grantId: 'thumbnail' };
      case 'save':
        return { id: 'saved' };
      case 'ocr':
        return { text: 'private-text' };
      case 'translate':
        return { text: 'translated' };
      case 'classify':
        return { plan: [1, 2], count: 2 };
      case 'move':
        return { count: 2 };
      default:
        return true;
    }
  });
  const engine = new WorkflowEngine({
    store,
    workspaceKey: 'user',
    authorize,
    invoke,
    confirmWrite,
    ...patch,
  });
  engines.push(engine);
  return { engine, store, invoke, authorize, confirmWrite };
}
async function finished(engine: WorkflowEngine, id: string): Promise<WorkflowRun> {
  let run: WorkflowRun | undefined;
  await vi.waitFor(
    async () => {
      run = await engine.getRun(id);
      expect(run?.finishedAt).toBeDefined();
    },
    { interval: 5, timeout: 2500 }
  );
  return run!;
}
afterEach(async () => {
  await Promise.all(engines.splice(0).map((engine) => engine.dispose()));
});

describe('workflow examples', () => {
  it('processes an authorized video event exactly once in the current workspace', async () => {
    const { engine, invoke, confirmWrite } = setup();
    await engine.saveDefinition({ ...download, enabled: true } as WorkflowDefinition);
    expect(await engine.handleEvent({ ...event, workspaceKey: 'other' })).toEqual([]);
    const [id] = await engine.handleEvent(event);
    expect((await finished(engine, id)).status).toBe('succeeded');
    expect(await engine.handleEvent(event)).toEqual([]);
    expect(invoke.mock.calls.map(([request]) => request.nodeId)).toEqual([
      'inspect',
      'transcode',
      'thumbnail',
      'save',
      'notify',
    ]);
    expect(invoke.mock.calls[0][0].payload).toEqual({ downloadId: 'd1' });
    expect(invoke.mock.calls[1][0]).toMatchObject({
      type: 'capability',
      operation: 'transcode',
      payload: { source: 'source' },
    });
    expect(confirmWrite).toHaveBeenCalledWith(
      expect.objectContaining({ write: { target: 'target', conflict: 'rename' } })
    );
  });
  it('skips video processing and every downstream write for other content', async () => {
    const { engine, invoke, confirmWrite } = setup();
    invoke.mockResolvedValueOnce({ mimeType: 'image/jpeg' });
    const run = await finished(
      engine,
      await engine.trial(download as WorkflowDefinition, { downloadId: 'd2' })
    );
    expect(run.outputs).toEqual({ isVideo: false });
    expect(run.nodes.slice(2).every((n) => n.status === 'skipped')).toBe(true);
    expect(confirmWrite).not.toHaveBeenCalled();
  });
  it('runs OCR, translation and a confirmed knowledge write as an unsaved trial', async () => {
    const { engine, store, invoke, confirmWrite } = setup();
    const id = await engine.trial(screenshot as WorkflowDefinition, {
      screenshotGrant: 'grant1',
      notebookId: 'private-notebook',
    });
    expect((await finished(engine, id)).outputs).toEqual({ documentId: 'saved' });
    expect(invoke.mock.calls[1][0].payload).toEqual({ language: 'zh-CN', text: 'private-text' });
    expect(invoke.mock.calls[2][0].payload.document).toMatchObject({ body: 'translated' });
    expect(confirmWrite).toHaveBeenCalledOnce();
    expect(await engine.listDefinitions()).toEqual([]);
    const persistent = JSON.stringify(await store.load());
    expect(persistent).not.toMatch(/grant1|private-text|translated|private-notebook|saved/);
  });
  it('maps the plan and requires a specific destination and conflict policy for moves', async () => {
    const { engine, invoke, confirmWrite } = setup();
    const def = files as WorkflowDefinition;
    await expect(engine.trial(def, { directoryGrant: 'dir' })).rejects.toThrow('MISSING_INPUT');
    await expect(
      engine.trial(def, { directoryGrant: 42, destinationGrant: 'dest' })
    ).rejects.toThrow('INPUT_TYPE');
    expect(invoke).not.toHaveBeenCalled();
    expect(
      (
        await finished(
          engine,
          await engine.trial(def, { directoryGrant: 'dir', destinationGrant: 'dest' })
        )
      ).outputs
    ).toEqual({ moved: 2 });
    expect(confirmWrite.mock.calls[0][0]).toMatchObject({
      write: { target: 'dest', conflict: 'skip' },
      payload: { source: 'dir', plan: [1, 2] },
    });
  });
});

const write: WorkflowNode = {
  ...node,
  write: { target: { value: 'target-grant' }, conflict: 'fail' },
};
describe('trusted workflow operations', () => {
  it.each(['command', 'capability'] as const)(
    'refuses a %s without automation opt-in or authorization',
    async (type) => {
      const { engine, invoke, authorize } = setup();
      const action: WorkflowNode =
        type === 'command'
          ? node
          : { type, id: node.id, pluginId: 'demo', capabilityId: 'convert', operation: 'run' };
      for (const access of [
        { ...granted, automation: false },
        { ...granted, authorized: false },
      ]) {
        authorize.mockReturnValueOnce(access);
        const run = await finished(engine, await engine.trial({ ...definition, nodes: [action] }));
        expect(run.error).toBe('NOT_AUTHORIZED');
      }
      expect(invoke).not.toHaveBeenCalled();
    }
  );
  it('requires target and host confirmation even for undisclosed writes or trials', async () => {
    const { engine, invoke, authorize, confirmWrite } = setup();
    authorize.mockReturnValue({ ...granted, writes: true });
    expect((await finished(engine, await engine.trial(definition))).error).toBe(
      'WRITE_TARGET_REQUIRED'
    );
    confirmWrite.mockResolvedValueOnce(false);
    const run = await finished(engine, await engine.trial({ ...definition, nodes: [write] }));
    expect(run.error).toBe('WRITE_DECLINED');
    expect(invoke).not.toHaveBeenCalled();
  });
  it('rechecks a grant after the user accepts', async () => {
    const { engine, invoke, authorize, confirmWrite } = setup();
    authorize
      .mockReturnValueOnce({ ...granted, writes: true })
      .mockReturnValueOnce({ ...granted, authorized: false });
    const run = await finished(engine, await engine.trial({ ...definition, nodes: [write] }));
    expect(confirmWrite).toHaveBeenCalledOnce();
    expect(run.error).toBe('NOT_AUTHORIZED');
    expect(invoke).not.toHaveBeenCalled();
  });
  it('does not dispatch if cancelled while awaiting a decision', async () => {
    const { engine, invoke, confirmWrite } = setup();
    const pending = Promise.withResolvers<boolean>();
    confirmWrite.mockReturnValueOnce(pending.promise);
    const id = await engine.trial({ ...definition, nodes: [write] });
    await vi.waitFor(() => expect(confirmWrite).toHaveBeenCalledOnce());
    expect(await engine.cancel(id)).toBe(true);
    pending.resolve(true);
    expect((await finished(engine, id)).status).toBe('cancelled');
    expect(invoke).not.toHaveBeenCalled();
  });
  it('retries only idempotent calls with a fresh authorization and redacts provider errors', async () => {
    const { engine, invoke, authorize, store } = setup();
    const retry = { ...definition, nodes: [{ ...node, retries: 2 }] };
    invoke.mockRejectedValueOnce(new Error('private-error'));
    const run = await finished(engine, await engine.trial(retry));
    expect(run.nodes[0].attempts).toBe(2);
    expect(run.status).toBe('succeeded');
    expect(authorize).toHaveBeenCalledTimes(2);
    authorize.mockReturnValue({ ...granted, idempotent: false });
    invoke.mockRejectedValueOnce(new Error('private-error'));
    const failed = await finished(engine, await engine.trial(retry));
    expect(failed.nodes[0].attempts).toBe(1);
    expect(failed.error).toBe('INVOCATION_FAILED');
    expect(JSON.stringify(await store.load())).not.toContain('private-error');
  });
  it('continues only independent branches after a failed step', async () => {
    const { engine, invoke } = setup();
    invoke.mockRejectedValueOnce(new Error());
    const run = await finished(
      engine,
      await engine.trial({
        ...definition,
        nodes: [
          { ...node, onError: 'continue' },
          { ...node, id: 'child', dependsOn: [node.id] },
          { ...node, id: 'independent' },
        ],
      })
    );
    expect(run.status).toBe('partial');
    expect(run.nodes.map((step) => step.status)).toEqual(['failed', 'skipped', 'succeeded']);
  });
  it.each(['run', 'node'])('bounds the %s timeout and propagates abort', async (mode) => {
    const { engine, invoke } = setup();
    invoke.mockReturnValueOnce(new Promise(() => {}));
    const draft =
      mode === 'run'
        ? { ...definition, timeoutMs: 30 }
        : { ...definition, nodes: [{ ...node, timeoutMs: 30 }] };
    const run = await finished(engine, await engine.trial(draft));
    expect(run.status).toBe('timed-out');
    expect(invoke.mock.calls[0][0].signal.aborted).toBe(true);
  });
  it('cancels on removal and rejects late responses and overlapping runs', async () => {
    const { engine, invoke } = setup();
    const pending = Promise.withResolvers<unknown>();
    invoke.mockReturnValueOnce(pending.promise);
    await engine.saveDefinition(definition);
    const id = await engine.run(definition.id);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    await expect(engine.run(definition.id)).rejects.toThrow('WORKFLOW_BUSY');
    await engine.deleteDefinition(definition.id);
    pending.resolve('late');
    expect((await finished(engine, id)).status).toBe('cancelled');
    expect((await engine.getRun(id))?.outputs).toBeUndefined();
  });
});

describe('workflow storage', () => {
  it('serializes concurrent changes, reloads only run metadata and does not replay interrupted work', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'workflow-test-'));
    try {
      const store = new FileWorkflowStore(directory);
      const { engine, invoke } = setup({ store });
      const second = { ...definition, id: 'second' };
      await Promise.all([engine.saveDefinition(definition), engine.saveDefinition(second)]);
      expect(await engine.listDefinitions()).toHaveLength(2);
      await engine.saveDefinition({ ...second, name: 'renamed' });
      await engine.deleteDefinition(definition.id);
      invoke.mockResolvedValueOnce('private-output');
      const run = await finished(engine, await engine.run(second.id));
      expect(run.outputs).toEqual({ value: 'private-output' });
      await engine.dispose();
      const saved = await readFile(path.join(directory, 'plugin-workflows-v1.json'), 'utf8');
      expect(saved).not.toContain('private-output');
      const snapshot = JSON.parse(saved) as WorkflowState;
      snapshot.runs.push({ ...snapshot.runs[0], id: 'interrupted', status: 'running' });
      await store.save(snapshot);
      const next = setup({ store });
      expect(await next.engine.listDefinitions()).toEqual([{ ...second, name: 'renamed' }]);
      expect((await next.engine.getRun('interrupted'))?.error).toBe('INTERRUPTED');
      expect(await next.engine.listRuns(second.id)).toHaveLength(2);
      expect(next.invoke).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it('prevents dispatch if the initial run record cannot be committed', async () => {
    const { engine, invoke } = setup({
      store: {
        load: async (): Promise<undefined> => undefined,
        save: async () => {
          throw new Error('disk error');
        },
      },
    });
    await expect(engine.trial(definition)).rejects.toThrow('disk error');
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('workflow lifecycle', () => {
  it('recovers the exact in-flight node after interruption without replaying the write', async () => {
    const first = setup();
    first.invoke.mockReturnValueOnce(new Promise(() => {}));
    const id = await first.engine.trial({ ...definition, nodes: [write] });
    await vi.waitFor(() => expect(first.invoke).toHaveBeenCalledOnce());
    const snapshot = structuredClone(await first.store.load());
    expect(snapshot?.runs[0].nodes[0]).toMatchObject({
      nodeId: 'run',
      attempts: 1,
      status: 'running',
    });
    await first.engine.dispose();
    expect(first.invoke.mock.calls[0][0].signal.aborted).toBe(true);
    const second = setup({ store: { load: async () => snapshot, save: async () => {} } });
    const run = await second.engine.getRun(id);
    expect(run?.nodes[0]).toMatchObject({ status: 'failed', error: 'INTERRUPTED' });
    expect(second.invoke).not.toHaveBeenCalled();
  });
  it('does not dispatch after a policy change between attempts', async () => {
    const { engine, authorize, invoke } = setup();
    authorize.mockReturnValueOnce(granted).mockReturnValueOnce({ ...granted, authorized: false });
    invoke.mockRejectedValueOnce(new Error());
    const run = await finished(
      engine,
      await engine.trial({ ...definition, nodes: [{ ...node, retries: 2 }] })
    );
    expect(run.error).toEqual('NOT_AUTHORIZED');
    expect(invoke).toHaveBeenCalledOnce();
  });
  it('limits simultaneous requests and releases resources on disposal', async () => {
    const { engine, invoke } = setup();
    invoke.mockImplementation(() => new Promise(() => {}));
    const ids = await Promise.all(
      [1, 2, 3, 4].map((n) => engine.trial({ ...definition, id: 'trial' + n }))
    );
    await expect(engine.trial(definition)).rejects.toThrow('WORKFLOW_BUSY');
    await engine.dispose();
    for (const id of ids) expect((await engine.getRun(id))?.status).toBe('cancelled');
    await expect(engine.trial(definition)).rejects.toThrow('ENGINE_CLOSED');
  });
});

it('keeps a terminal state in memory when the final save fails, without replaying the operation', async () => {
  const onError = vi.fn();
  let fail = true;
  const { engine, invoke } = setup({
    onError,
    store: {
      load: async (): Promise<undefined> => undefined,
      save: async (state) => {
        if (fail && state.runs[0]?.finishedAt) throw new Error('private disk error');
      },
    },
  });
  const id = await engine.trial(definition);
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('RUN_SAVE_FAILED'));
  expect(await engine.getRun(id)).toMatchObject({ status: 'partial', error: 'RUN_SAVE_FAILED' });
  fail = false;
  await engine.saveDefinition(definition);
  expect(invoke).toHaveBeenCalledOnce();
});
