import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { createNeteaseSource } from './netease';

const SERVICE_ID = 'netease-api';

async function configureApi(api: PluginRuntimeApi, signal: AbortSignal) {
  const settings = await api.settings.list();
  const managed = settings.apiManaged !== false;
  const current = typeof settings.apiBase === 'string' ? settings.apiBase.trim() : '';
  const manual = current && !current.startsWith('http://127.0.0.1:');
  if (!managed || manual) return current;
  const { origin } = await api.process.ensureService(SERVICE_ID);
  signal.throwIfAborted();
  await api.settings.set('apiBase', origin);
  await api.settings.set('allowLocalApi', true);
  await api.settings.set('apiManaged', true);
  await api.settings.set('apiStatus', '本机 API 已自动启动');
  return origin;
}

export async function activate(
  api: PluginRuntimeApi,
  _context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  try {
    await configureApi(api, signal);
    const handle = await api.music.sources.register(createNeteaseSource(api, signal));
    const dispose = () => {
      void handle.unregister().catch(() => undefined);
      void api.process.stopService(SERVICE_ID).catch(() => undefined);
      void api.settings.set('apiStatus', '本机 API 已停止').catch(() => undefined);
    };
    if (signal.aborted) return dispose();
    signal.addEventListener('abort', dispose, { once: true });
    await api.lifecycle.ready();
  } catch (error) {
    await api.process.stopService(SERVICE_ID).catch(() => undefined);
    await api.settings.set('apiStatus', error instanceof Error ? '自动启动失败' : '自动启动失败').catch(() => undefined);
    throw error;
  }
}
