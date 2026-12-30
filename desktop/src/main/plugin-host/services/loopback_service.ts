import { randomUUID } from 'node:crypto';
import { utilityProcess, type UtilityProcess } from 'electron';
import path from 'node:path';

type ServiceChild = Pick<UtilityProcess, 'once' | 'kill' | 'pid'>;
type Launcher = (entry: string, pluginId: string, nonce: string) => ServiceChild;

interface ServiceInstance {
  pluginId: string;
  runtimeId: number;
  id: string;
  controller: AbortController;
  child?: ServiceChild;
  origin?: string;
  ready: Promise<{ origin: string }>;
}

const launch: Launcher = (entry, pluginId, nonce) =>
  utilityProcess.fork(entry, [], {
    cwd: path.dirname(entry),
    serviceName: 'plugin-service-' + pluginId,
    stdio: 'ignore',
    env: {
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      GUYANTOOLS_SERVICE_NONCE: nonce,
    },
  });

/** A service and its temporary network authorization belong to one worker instance. */
export class LoopbackServices {
  private readonly active = new Set<ServiceInstance>();

  constructor(private readonly fork: Launcher = launch, private readonly timeoutMs = 8000) {}

  ensure(
    pluginId: string,
    runtimeId: number,
    id: string,
    verify: () => Promise<string | undefined>,
    onExit: () => void
  ) {
    const existing = this.find(pluginId, runtimeId, id);
    if (existing) return existing.ready;
    const controller = new AbortController();
    const instance: ServiceInstance = {
      pluginId, runtimeId, id, controller,
      ready: Promise.resolve().then(() => this.start(instance, verify, onExit)),
    };
    this.active.add(instance);
    controller.signal.addEventListener('abort', () => {
      this.active.delete(instance);
      instance.child?.kill();
    }, { once: true });
    return instance.ready;
  }

  private async start(
    instance: ServiceInstance,
    verify: () => Promise<string | undefined>,
    onExit: () => void
  ) {
    const { controller, pluginId } = instance;
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(new Error('PLUGIN_SERVICE_TIMEOUT')), this.timeoutMs);
    timer.unref?.();
    try {
      const entry = await verify();
      signal.throwIfAborted();
      if (!entry) throw new Error('PLUGIN_SERVICE_INTEGRITY_FAILED');
      const nonce = randomUUID();
      const child = this.fork(entry, pluginId, nonce);
      instance.child = child;
      const port = await new Promise<number>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        child.once('exit', () => {
          if (!this.active.delete(instance)) return;
          instance.child = undefined;
          controller.abort(new Error('PLUGIN_SERVICE_EXITED'));
          if (instance.origin) onExit();
        });
        child.once('error', () => controller.abort(new Error('PLUGIN_SERVICE_FAILED')));
        child.once('message', (message: unknown) => {
          const value = (message as { port?: unknown } | null)?.port;
          if (typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535)
            resolve(value);
          else reject(new Error('PLUGIN_SERVICE_PORT_INVALID'));
        });
      });
      signal.throwIfAborted();
      const origin = 'http://127.0.0.1:' + port;
      const health = await fetch(origin + '/health', { redirect: 'error', signal });
      await health.body?.cancel();
      signal.throwIfAborted();
      if (health.status !== 200 || health.headers.get('x-guyan-service') !== nonce)
        throw new Error('PLUGIN_SERVICE_HEALTH_FAILED');
      instance.origin = origin;
      return { origin };
    } catch (error) {
      controller.abort(error);
      throw signal.reason;
    } finally {
      clearTimeout(timer);
    }
  }

  private find(pluginId: string, runtimeId: number, id: string) {
    return [...this.active].find((item) =>
      item.pluginId === pluginId && item.runtimeId === runtimeId && item.id === id);
  }

  ownsOrigin(pluginId: string, origin: string) {
    for (const item of this.active)
      if (item.pluginId === pluginId && item.origin === origin) return true;
    return false;
  }

  listProcesses() {
    return [...this.active].flatMap(({ pluginId, child }) =>
      child?.pid ? [{ pluginId, pid: child.pid }] : []);
  }

  stopService(pluginId: string, runtimeId: number, id: string) {
    this.find(pluginId, runtimeId, id)?.controller.abort(new Error('PLUGIN_SERVICE_STOPPED'));
  }

  stopRuntime(runtimeId: number) {
    for (const item of this.active)
      if (item.runtimeId === runtimeId) item.controller.abort(new Error('PLUGIN_SERVICE_STOPPED'));
  }

  stopPlugin(pluginId?: string) {
    for (const item of this.active)
      if (pluginId === undefined || pluginId === item.pluginId)
        item.controller.abort(new Error('PLUGIN_SERVICE_STOPPED'));
  }
}
