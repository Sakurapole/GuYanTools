import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoopbackServices } from './loopback_service';

type Child = {
  pid: number;
  kill: ReturnType<typeof vi.fn>;
  once: (event: string, listener: (...args: unknown[]) => void) => Child;
};

function child() {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const value: Child = {
    pid: 42,
    kill: vi.fn(),
    once(event, listener) {
      listeners.set(event, listener);
      return value;
    },
  };
  return { value, listeners };
}

describe('LoopbackServices', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reuses one managed service and health-checks its dynamic port', async () => {
    const process = child();
    let nonce = '';
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(null, { status: 200, headers: { 'x-guyan-service': nonce } })
    );
    const manager = new LoopbackServices((entry, pluginId, serviceNonce) => {
      expect(entry).toBe('C:/plugin/bin/api.cjs');
      expect(pluginId).toBe('source');
      expect(serviceNonce).toBeTruthy();
      nonce = serviceNonce;
      return process.value as never;
    });
    const verify = vi.fn(async () => 'C:/plugin/bin/api.cjs');
    const first = manager.ensure('source', 7, 'api', verify, vi.fn());
    await vi.waitFor(() => expect(process.listeners.has('message')).toBe(true));
    const message = process.listeners.get('message');
    message?.({ port: 31234 });
    await expect(first).resolves.toEqual({ origin: 'http://127.0.0.1:31234' });
    const second = manager.ensure('source', 7, 'api', verify, vi.fn());
    await expect(second).resolves.toEqual({ origin: 'http://127.0.0.1:31234' });
    expect(verify).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:31234/health', expect.objectContaining({ redirect: 'error' }));
    expect(manager.ownsOrigin('source', 'http://127.0.0.1:31234')).toBe(true);
  });

  it('kills a service on runtime shutdown and rejects an invalid health response', async () => {
    const process = child();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const manager = new LoopbackServices(() => process.value as never);
    const call = manager.ensure('source', 7, 'api', async () => 'api.cjs', vi.fn());
    await vi.waitFor(() => expect(process.listeners.has('message')).toBe(true));
    process.listeners.get('message')?.({ port: 31235 });
    await expect(call).rejects.toThrow('PLUGIN_SERVICE_HEALTH_FAILED');
    manager.stopRuntime(7);
    expect(process.value.kill).toHaveBeenCalled();
  });
});
