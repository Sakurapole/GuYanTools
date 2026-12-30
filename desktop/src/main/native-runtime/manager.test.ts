import { describe, expect, it } from 'vitest';
import type { NativeRuntimeManifest } from '@/contracts/native_runtime';
import { NativeRuntimeManager, type NativeRuntimeProcess } from './manager';

const manifest: NativeRuntimeManifest = {
  backend: 'slint',
  protocolVersion: 1,
  tokensVersion: '1.0.0',
  entry: { win32: 'native/test.exe' },
  windows: [{ id: 'test', role: 'desktop-widget', frameless: true }],
};

function fakeProcess() {
  let exitListener: ((code: number | null) => void) | null = null;
  const messageListeners = new Set<(message: import('@/contracts/native_runtime').NativeRuntimeMessage) => void>();
  const sent: import('@/contracts/native_runtime').NativeRuntimeMessage[] = [];
  const process: NativeRuntimeProcess = {
    pid: 123,
    send: (message) => {
      sent.push(message);
      if (message.type === 'request' && message.id) {
        queueMicrotask(() => messageListeners.forEach((listener) => listener({
          version: 1,
          type: 'response',
          id: message.id,
          ok: true,
          payload: { echoed: message.payload },
        })));
      }
    },
    kill: () => exitListener?.(0),
    onExit: (listener) => {
      exitListener = listener;
      return () => {
        if (exitListener === listener) exitListener = null;
      };
    },
    onMessage: (listener) => {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
  };
  return {
    process,
    sent,
    exit: (code: number | null) => exitListener?.(code),
    emit: (message: import('@/contracts/native_runtime').NativeRuntimeMessage) => {
      messageListeners.forEach((listener) => listener(message));
    },
  };
}

describe('NativeRuntimeManager', () => {
  it('moves a fake runtime through handshake and ready states', async () => {
    const fake = fakeProcess();
    const manager = new NativeRuntimeManager({
      createProcess: async () => fake.process,
      handshakeTimeoutMs: 100,
    });
    const handlePromise = manager.start('guyantools.test', manifest, 4);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const handle = await handlePromise;
    expect(handle.summary()).toMatchObject({
      pluginId: 'guyantools.test',
      generation: 4,
      state: 'ready',
    });
    await manager.stop('guyantools.test', 'test');
    expect(manager.get('guyantools.test')).toBeNull();
  });

  it('supports host-to-runtime request/response calls', async () => {
    const fake = fakeProcess();
    const manager = new NativeRuntimeManager({ createProcess: async () => fake.process });
    await manager.start('guyantools.test', manifest, 5);
    await expect(manager.invoke('guyantools.test', 'runtime.test.echo', { value: 1 })).resolves.toEqual({
      echoed: { value: 1 },
    });
    await manager.stop('guyantools.test', 'test');
  });

  it('routes runtime requests through the host request handler', async () => {
    const fake = fakeProcess();
    const manager = new NativeRuntimeManager({
      createProcess: async () => fake.process,
      onRequest: async (_pluginId, message) => ({ acceptedChannel: message.channel }),
    });
    await manager.start('guyantools.test', manifest, 8);
    fake.emit({
      version: 1,
      type: 'request',
      id: '8:child-1',
      channel: 'runtime.host.get-theme',
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.sent).toContainEqual(expect.objectContaining({
      type: 'response',
      id: '8:child-1',
      ok: true,
      payload: { acceptedChannel: 'runtime.host.get-theme' },
    }));
    await manager.stop('guyantools.test', 'test');
  });

  it('marks transient screenshot host failures retryable but keeps validation errors terminal', async () => {
    const fake = fakeProcess();
    const manager = new NativeRuntimeManager({
      createProcess: async () => fake.process,
      onRequest: async (_pluginId, message) => {
        if (message.channel === 'runtime.screenshot.capture') {
          throw new Error('SCREENSHOT_CAPTURE_FAILED: transient desktop capture failure');
        }
        throw new Error('SCREENSHOT_BOUNDS_INVALID: selection outside display');
      },
    });
    await manager.start('guyantools.test', manifest, 12);

    for (const [id, channel, retryable] of [
      ['12:capture', 'runtime.screenshot.capture', true],
      ['12:bounds', 'runtime.screenshot.validate', false],
    ] as const) {
      fake.emit({ version: 1, type: 'request', id, channel });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fake.sent).toContainEqual(expect.objectContaining({
        type: 'response',
        id,
        ok: false,
        error: expect.objectContaining({ retryable }),
      }));
    }
    await manager.stop('guyantools.test', 'test');
  });

  it.each(['tool-window', 'desktop-widget', 'overlay'] as const)(
    'treats a clean exit of a ready %s according to its session role',
    async (role) => {
      const fake = fakeProcess();
      const exits: string[] = [];
      const manager = new NativeRuntimeManager({
        createProcess: async () => fake.process,
        onUnexpectedExit: (id) => exits.push(id),
      });
      const handle = await manager.start('guyantools.test', {
        ...manifest, windows: [{ id: 'test', role }],
      }, 1);
      fake.exit(0);
      expect(handle.summary().state).toBe(role === 'overlay' ? 'crashed' : 'stopped');
      expect(manager.get('guyantools.test')).toBeNull();
      expect(exits).toHaveLength(role === 'overlay' ? 1 : 0);
    }
  );

  it('cleans up when the process exits unexpectedly', async () => {
    const fake = fakeProcess();
    const exits: Array<{ pluginId: string; generation: number }> = [];
    const manager = new NativeRuntimeManager({
      createProcess: async () => fake.process,
      onUnexpectedExit: (pluginId, generation) => exits.push({ pluginId, generation }),
    });
    const handle = await manager.start('guyantools.test', manifest, 1);
    fake.exit(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(handle.summary().state).toBe('crashed');
    expect(manager.get('guyantools.test')).toBeNull();
    expect(exits).toEqual([{ pluginId: 'guyantools.test', generation: 1 }]);
  });

  it('does not let an old exit callback remove a newer generation', async () => {
    const first = fakeProcess();
    const second = fakeProcess();
    let calls = 0;
    const manager = new NativeRuntimeManager({
      createProcess: async () => (calls++ === 0 ? first.process : second.process),
    });
    await manager.start('guyantools.test', manifest, 1);
    const current = await manager.start('guyantools.test', manifest, 2);
    first.exit(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(manager.get('guyantools.test')?.summary()).toMatchObject({ generation: 2 });
    expect(current.summary().state).toBe('ready');
  });

  it('rejects an incompatible design-token major before spawning', async () => {
    let spawned = false;
    const manager = new NativeRuntimeManager({
      createProcess: async () => {
        spawned = true;
        return fakeProcess().process;
      },
    });
    await expect(manager.start('guyantools.test', {
      ...manifest,
      tokensVersion: '2.0.0',
    }, 1)).rejects.toThrow('NATIVE_RUNTIME_TOKENS_VERSION_UNSUPPORTED');
    expect(spawned).toBe(false);
  });

  it('kills and removes a process whose handshake times out', async () => {
    const fake = fakeProcess();
    let killed = false;
    const manager = new NativeRuntimeManager({
      handshakeTimeoutMs: 5,
      createProcess: async () => ({
        ...fake.process,
        waitForReady: () => new Promise<void>(() => undefined),
        kill: () => { killed = true; fake.exit(0); },
      }),
    });
    await expect(manager.start('guyantools.test', manifest, 1)).rejects.toThrow(
      'NATIVE_RUNTIME_HANDSHAKE_TIMEOUT'
    );
    expect(killed).toBe(true);
    expect(manager.get('guyantools.test')).toBeNull();
  });
});

describe('native process lifecycle', () => {
  it('lets desktop windows finish authorized storage writes before exit and coalesces stops', async () => {
    const child = fakeProcess();
    const requests: string[] = [];
    let killed = false;
    let closes = 0;
    const manager = new NativeRuntimeManager({
      createProcess: async () => ({
        ...child.process,
        send(message) {
          if (message.channel === 'runtime.window.action') {
            ++closes;
            expect(message.payload).toEqual({ action: 'close' });
            child.emit({ version: 1, type: 'response', id: message.id, ok: true, payload: { accepted: true } });
          }
        },
        kill() { killed = true; },
      }),
      onRequest: async (_, message) => { requests.push(message.channel!); },
    });
    const handle = await manager.start('demo.cards', manifest, 1);
    const stops = [manager.stop('demo.cards', 'user-request'), manager.stop('demo.cards', 'app-quit')];
    await Promise.resolve();
    expect(handle.summary().state).toBe('draining');
    child.emit({ version: 1, type: 'request', id: '1:write', channel: 'storage.set' });
    child.emit({ version: 1, type: 'request', id: '1:read', channel: 'files.open' });
    expect(requests).toEqual(['storage.set']);
    child.exit(0);
    await Promise.all(stops);
    expect(closes).toBe(1);
    expect(killed).toBe(false);
    expect(manager.list()).toHaveLength(0);
  });

  it('keeps immediate shutdown for ordinary windows, overlays and floating widgets', async () => {
    for (const role of ['tool-window', 'overlay', 'desktop-widget'] as const) {
      const child = fakeProcess();
      const manager = new NativeRuntimeManager({ createProcess: async () => child.process });
      await manager.start('demo.tool', {
        ...manifest, windows: [{ id: 'main', role, alwaysOnTop: role === 'desktop-widget' }],
      }, 1);
      await manager.stopAll('app-quit');
      expect(child.sent).toEqual([]);
    }
  });

  it('treats code zero as a normal user close and detaches old events',async()=>{
    const child=fakeProcess();
    const crashes:string[]=[];
    const events:string[]=[];
    const manager=new NativeRuntimeManager({createProcess:async()=>child.process,onUnexpectedExit:id=>crashes.push(id),onEvent:id=>{events.push(id);}});
    const handle=await manager.start('id',manifest,3);
    child.exit(0);
    child.emit({version:1,type:'event',channel:'theme.changed'});
    expect(handle.summary().state).toBe('stopped');
    expect(manager.list()).toHaveLength(0);
    expect(crashes).toEqual([]);
    expect(events).toEqual([]);
  });
  it('reaps a late spawn when disabled during process creation',async()=>{
    const child=fakeProcess();
    let killed=false;
    let release!: (child:NativeRuntimeProcess)=>void;
    const spawned=new Promise<NativeRuntimeProcess>(resolve=>{release=resolve;});
    const manager=new NativeRuntimeManager({createProcess:()=>spawned});
    const launch=manager.start('id',manifest,4);
    await manager.stop('id','disabled');
    release({...child.process,kill:()=>{killed=true;}});
    await expect(launch).rejects.toThrow('NATIVE_RUNTIME_STOPPED');
    expect(killed).toBe(true);
    expect(manager.list()).toHaveLength(0);
  });
});
