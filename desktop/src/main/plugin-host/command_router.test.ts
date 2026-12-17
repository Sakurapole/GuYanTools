import { afterEach, describe, expect, it, vi } from 'vitest';
import { PluginCommandRouter, type PluginCommandExecutionContext } from './command_router';

describe('PluginCommandRouter runtime handlers', () => {
  it('routes a contributed command to a registered runtime', async () => {
    const router = new PluginCommandRouter();
    router.register('guyantools.demo', 'guyantools.demo.resolve', () =>
      router.invokeRuntime('guyantools.demo', 'guyantools.demo.resolve', {
        url: 'https://example.com',
      })
    );
    router.registerRuntime('guyantools.demo', 'runtime-1', async (request) => ({
      runtimeId: 'runtime-1',
      payload: request.payload,
    }));

    await expect(
      router.execute('guyantools.demo', 'guyantools.demo.resolve', { url: 'https://example.com' })
    ).resolves.toMatchObject({
      accepted: true,
      result: { runtimeId: 'runtime-1' },
    });
  });

  it('removes runtime handlers and rejects commands after runtime cleanup', async () => {
    const router = new PluginCommandRouter();
    router.register('guyantools.demo', 'guyantools.demo.resolve', () =>
      router.invokeRuntime('guyantools.demo', 'guyantools.demo.resolve')
    );
    router.registerRuntime('guyantools.demo', 'runtime-1', async () => 'ok');
    router.unregisterRuntime('runtime-1');

    await expect(router.execute('guyantools.demo', 'guyantools.demo.resolve')).rejects.toThrow(
      'PLUGIN_RUNTIME_UNAVAILABLE'
    );
  });
});

const owner = 'guyantools.demo';
const id = owner + '.resolve';
const command = { id, title: 'Resolve' };

describe('command execution policy', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('denies a forged source before dispatch and accepts the host widget entry', async () => {
    const router = new PluginCommandRouter();
    const handler = vi.fn(() => ({ value: 1 }));
    router.register(owner, { ...command, visibility: 'widget' }, handler);
    await expect(router.execute(owner, id, { source: 'widget' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(router.execute(owner, id, undefined, { source: 'internal' })).rejects.toThrow(
      'PLUGIN_COMMAND_DENIED'
    );
    expect(handler).not.toHaveBeenCalled();
    await expect(router.execute(owner, id, undefined, { source: 'widget' })).resolves.toEqual({
      accepted: true,
      result: { value: 1 },
    });
  });

  it('preserves legacy payloads, numeric deadlines and the automation boundary', async () => {
    const router = new PluginCommandRouter();
    router.register(owner, id, (value) => value);
    await expect(router.execute(owner, id, 'value', 100)).resolves.toEqual({
      accepted: true,
      result: 'value',
    });
    await expect(router.execute(owner, id, [], { source: 'event' })).resolves.toMatchObject({
      result: [],
    });
    await expect(router.execute(owner, id, null, { source: 'automation' })).rejects.toThrow(
      'PLUGIN_COMMAND_DENIED'
    );
  });

  it('enforces owner and declaration at registration', () => {
    const router = new PluginCommandRouter();
    expect(() => router.register('other', command, vi.fn())).toThrow('PLUGIN_COMMAND_DENIED');
    expect(() => router.register(owner, { ...command, timeoutMs: -1 }, vi.fn())).toThrow(
      'PLUGIN_CONTRIBUTION_INVALID'
    );
  });

  it('checks arguments before dispatch and validates sync and async results', async () => {
    const router = new PluginCommandRouter();
    const handler = vi
      .fn()
      .mockReturnValueOnce([])
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ok: true });
    router.register(
      owner,
      {
        ...command,
        arguments: [{ name: 'count', type: 'number', required: true, min: 1 }],
        resultType: 'object',
      },
      handler
    );
    await expect(router.execute(owner, id, { count: 0 })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(handler).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++) {
      await expect(router.execute(owner, id, { count: 1 })).rejects.toMatchObject({
        code: 'INVALID_INPUT',
        message: expect.stringContaining('PLUGIN_COMMAND_RESULT_INVALID'),
      });
    }
    await expect(router.execute(owner, id, { count: 1 })).resolves.toMatchObject({
      result: { ok: true },
    });
  });

  it('preserves structured errors and permits only explicit or idempotent retries', async () => {
    vi.useFakeTimers();
    const router = new PluginCommandRouter();
    const handler = vi
      .fn()
      .mockRejectedValueOnce(new Error('PLUGIN_NETWORK_FAILED'))
      .mockReturnValue('ok');
    router.register(owner, command, handler);
    await expect(router.execute(owner, id)).rejects.toMatchObject({
      code: 'NETWORK_FAILED',
      retryable: true,
    });
    await expect(router.execute(owner, id, null, { retry: 'automatic' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(router.execute(owner, id, null, { retry: 'user' })).resolves.toMatchObject({
      result: 'ok',
    });
    router.register(owner, { ...command, idempotent: true }, handler);
    await expect(router.execute(owner, id, null, { retry: 'automatic' })).resolves.toMatchObject({
      result: 'ok',
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('forwards valid progress only during execution and clears the timer', async () => {
    vi.useFakeTimers();
    const router = new PluginCommandRouter();
    const onProgress = vi.fn();
    let context!: PluginCommandExecutionContext;
    router.register(owner, command, async (_, ctx) => {
      context = ctx;
      ctx.reportProgress({ progress: 25, message: 'reading' });
      return 'ok';
    });
    await router.execute(owner, id, undefined, { onProgress });
    context.reportProgress({ progress: 100 });
    expect(onProgress.mock.calls).toEqual([[{ progress: 25, message: 'reading' }]]);
    router.register(owner, command, (_, ctx) => ctx.reportProgress({ progress: 110 }));
    await expect(router.execute(owner, id, undefined, { onProgress })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts a stalled handler at the earlier deadline and ignores late callbacks', async () => {
    vi.useFakeTimers();
    const router = new PluginCommandRouter();
    const onProgress = vi.fn();
    let context!: PluginCommandExecutionContext;
    let finish!: () => void;
    router.register(owner, { ...command, timeoutMs: 15 }, (_, ctx) => {
      context = ctx;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    const pending = router.execute(owner, id, undefined, { timeoutMs: 100, onProgress });
    const check = expect(pending).rejects.toThrow('PLUGIN_COMMAND_TIMEOUT');
    await vi.advanceTimersByTimeAsync(15);
    await check;
    expect(context.signal.aborted).toBe(true);
    context.reportProgress({ progress: 100 });
    finish();
    expect(onProgress).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('honors caller abort only when opted in and releases the listener', async () => {
    vi.useFakeTimers();
    const router = new PluginCommandRouter();
    const abort = new AbortController();
    const remove = vi.spyOn(abort.signal, 'removeEventListener');
    const handler = vi.fn(
      (_: unknown, ctx: PluginCommandExecutionContext) =>
        new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve()))
    );
    router.register(owner, { ...command, cancellable: true }, handler);
    const pending = router.execute(owner, id, undefined, { signal: abort.signal });
    abort.abort();
    await expect(pending).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
    expect(handler.mock.calls[0][1].signal.aborted).toBe(true);
    expect(remove).toHaveBeenCalled();
    await expect(router.execute(owner, id, undefined, { signal: abort.signal })).rejects.toThrow(
      'PLUGIN_COMMAND_CANCELLED'
    );
    expect(handler).toHaveBeenCalledTimes(1);
    router.register(owner, command, () => 42);
    await expect(
      router.execute(owner, id, undefined, { signal: abort.signal })
    ).resolves.toMatchObject({ result: 42 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('isolates overlapping calls to the same command', async () => {
    vi.useFakeTimers();
    const router = new PluginCommandRouter();
    const abort = new AbortController();
    const onProgress = vi.fn();
    const contexts: PluginCommandExecutionContext[] = [];
    let finish!: (value: string) => void;
    router.register(owner, { ...command, cancellable: true }, (_, ctx) => {
      contexts.push(ctx);
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    });
    const first = router.execute(owner, id, undefined, { signal: abort.signal, onProgress });
    const second = router.execute(owner, id, undefined, { onProgress });
    abort.abort();
    await expect(first).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
    contexts[0].reportProgress({ progress: 100 });
    contexts[1].reportProgress({ progress: 50 });
    expect(onProgress.mock.calls).toEqual([[{ progress: 50 }]]);
    expect(vi.getTimerCount()).toBe(1);
    finish('second');
    await expect(second).resolves.toMatchObject({ result: 'second' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops pending work on plugin cleanup even without caller cancellation support', async () => {
    vi.useFakeTimers();
    const router = new PluginCommandRouter();
    router.register(owner, id, () => new Promise(() => {}));
    const pending = router.execute(owner, id);
    router.unregisterPlugin('other');
    router.unregisterPlugin(owner);
    await expect(pending).rejects.toMatchObject({ code: 'PLUGIN_DISABLED' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
