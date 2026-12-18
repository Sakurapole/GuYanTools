import { h, provide, type Component } from 'vue';
import type { PluginRuntimeApi, PluginRuntimeContext } from '../../../../../packages/plugin-sdk/src/contracts.js';
import { registerRemoteWidgets } from '../../../../../packages/plugin-sdk/src/remote_vue.js';
import { createWorkbench, workbenchKey } from './runtime';

export async function activate(api: PluginRuntimeApi, context: PluginRuntimeContext, signal: AbortSignal) {
  if (signal.aborted) return;
  const lab = createWorkbench(api, context.pluginId, signal);
  // The page and all home instances share only this activation's data, not view-local controls.
  function surface(module: { default: Component; css: string }) {
    return { css: module.css, default: { setup() {
      provide(workbenchKey, lab);
      return () => h(module.default);
    } } };
  }
  const dispose = registerRemoteWidgets(api, {
    'page:main': () => import('../pages/main').then(surface),
    home: () => import('../widgets/home').then(surface),
  });
  const off = api.jobs.onEvent(lab.onJob);
  function stop() {
    signal.removeEventListener('abort', stop);
    off();
    dispose();
  }
  signal.addEventListener('abort', stop, {once:true});
  try {
    await api.commands.register(lab.command, lab.submit);
    if (signal.aborted) return;
    await api.lifecycle.ready();
    // Python/GPU probes can take longer than the host's worker startup budget.
    if (!signal.aborted) void lab.initialize();
  } catch (error) {
    if (!signal.aborted) stop();
    throw error;
  }
}
