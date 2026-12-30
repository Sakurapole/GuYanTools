import type {
  PluginRuntimeApi,
  PluginRuntimeContext,
  MusicSourceHandle,
} from '@guyantools/plugin-sdk';
import { createQqSource } from './qq.ts';

const serviceId = 'qq-api';

export async function activate(
  api: PluginRuntimeApi,
  _context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  let handle: MusicSourceHandle | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    void handle?.unregister().catch(() => undefined);
    void api.process.stopService(serviceId).catch(() => undefined);
  };
  try {
    const { origin } = await api.process.ensureService(serviceId);
    signal.throwIfAborted();
    handle = await api.music.sources.register(createQqSource(api, origin, signal));
    signal.throwIfAborted();
    signal.addEventListener('abort', dispose, { once: true });
    await api.lifecycle.ready();
  } catch (error) {
    dispose();
    if (!signal.aborted) throw error;
  }
}
