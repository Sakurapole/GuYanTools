import { describe, expect, it, vi } from 'vitest';
import { createCommandTransport, type PluginCommandExecution } from '../src/command_transport';

function setup() {
  const listeners = new Map<string, (message: unknown) => void>();
  const invoke = vi.fn(async (..._args: unknown[]) => undefined);
  const transport = createCommandTransport(invoke, (channel, callback) => {
    listeners.set(channel, callback);
    return () => listeners.delete(channel);
  });
  const send = (requestId: string) =>
    listeners.get('plugin-runtime:command:invoke')?.({
      requestId,
      commandId: 'demo.run',
      payload: 42,
    });
  const cancel = (requestId: string) =>
    listeners.get('plugin-runtime:command:cancel')?.({ requestId });
  return { invoke, transport, send, cancel, listeners };
}

describe('runtime command transport', () => {
  it('sends progress and one result, and closes the context after settlement', async () => {
    const { invoke, transport, send, cancel } = setup();
    let execution!: PluginCommandExecution;
    const listener = vi.fn();
    transport.set('demo.run', (value, ctx) => {
      execution = ctx;
      ctx.onCancel(listener);
      ctx.reportProgress({ progress: 50, message: 'working' });
      return value;
    });
    send('one');
    await Promise.resolve();
    cancel('one');
    execution.reportProgress({ progress: 100 });
    expect(listener).not.toHaveBeenCalled();
    expect(invoke.mock.calls).toEqual([
      ['plugin-runtime:commands:progress', 'one', { progress: 50, message: 'working' }],
      ['plugin-runtime:commands:respond', 'one', { ok: true, result: 42 }],
    ]);
  });

  it('isolates concurrent requests, ignores duplicates and drops late progress and results', async () => {
    const { invoke, transport, send, cancel } = setup();
    const runs: Array<{ ctx: PluginCommandExecution; finish: () => void }> = [];
    const cancelled = vi.fn();
    const removed = vi.fn();
    transport.set(
      'demo.run',
      (_, ctx) =>
        new Promise<void>((finish) => {
          runs.push({ ctx, finish });
          ctx.onCancel(removed)();
          ctx.onCancel(cancelled);
        })
    );
    send('one');
    send('one');
    send('two');
    cancel('unknown');
    cancel('one');
    cancel('one');
    expect(runs).toHaveLength(2);
    expect(runs[0].ctx.isCancelled()).toBe(true);
    expect(runs[1].ctx.isCancelled()).toBe(false);
    expect(cancelled).toHaveBeenCalledOnce();
    expect(removed).not.toHaveBeenCalled();
    runs[0].ctx.onCancel(removed);
    expect(removed).toHaveBeenCalledOnce();
    runs[0].ctx.reportProgress({ progress: 30 });
    runs[0].finish();
    runs[1].finish();
    await Promise.resolve();
    expect(invoke.mock.calls).toEqual([
      ['plugin-runtime:commands:respond', 'two', { ok: true, result: undefined }],
    ]);
  });

  it('reports synchronous validation errors without sending invalid updates', async () => {
    const { invoke, transport, send } = setup();
    transport.set('demo.run', (_, ctx) => ctx.reportProgress({ progress: 101 }));
    send('one');
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin-runtime:commands:respond', 'one', {
      ok: false,
      error: { code: 'INTERNAL', message: 'PLUGIN_COMMAND_PROGRESS_INVALID', retryable: false },
    });
  });

  it('cleans up subscriptions and pending work on repeated dispose', async () => {
    const { invoke, transport, send, listeners } = setup();
    const cancelled = vi.fn();
    transport.set(
      'demo.run',
      (_, ctx) =>
        new Promise<void>((resolve) => {
          ctx.onCancel(() => {
            cancelled();
            resolve();
          });
        })
    );
    send('one');
    send('two');
    transport.dispose();
    transport.dispose();
    await Promise.resolve();
    expect(listeners.size).toBe(0);
    expect(cancelled).toHaveBeenCalledTimes(2);
    expect(invoke).not.toHaveBeenCalled();
  });
});
