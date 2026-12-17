import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import { createPlayer } from './playback';
import { control } from './protocol';
import { bindPlayer } from './workerPlayer';

export async function activate(api: PluginRuntimeApi, context: PluginRuntimeContext, signal: AbortSignal) {
  if (signal.aborted) return;
  const player = await createPlayer(api, context, signal);
  if (signal.aborted) return player.dispose();
  let unbind: (() => void) | undefined;
  let closeViews: (() => void) | undefined;
  function close() {
    signal.removeEventListener('abort', close);
    unbind?.();
    player.dispose();
    closeViews?.();
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    unbind = bindPlayer(player);
    closeViews = registerRemoteWidgets(api, {
      player: () => import('../widgets/player'),
      'page:main': () => import('../widgets/main'),
    });
    if (context.permissions.includes('commands.execute')) {
      await api.commands.register(control, player.dispatch);
    }
    if (signal.aborted) return;
    await api.lifecycle.ready();
  } catch (error) {
    close();
    throw error;
  }
}
