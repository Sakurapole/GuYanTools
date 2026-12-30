import type { PooledPluginActivation } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import { createAggregatorStore } from './store';

export const activate: PooledPluginActivation = async (api, context, signal) => {
  if (signal.aborted) return;

  const store = createAggregatorStore(api, context, signal);
  let disposeViews: (() => void) | undefined;

  function close() {
    signal.removeEventListener('abort', close);
    disposeViews?.();
    store.dispose();
  }

  signal.addEventListener('abort', close, { once: true });

  try {
    await store.hydrate();
    if (signal.aborted) return;

    if (context.permissions.includes('commands.execute')) {
      if (context.permissions.includes('background.run')) {
        await api.commands.register(
          'guyantools.feed-aggregator.refresh-scheduled',
          async (_payload, execution) => {
            await store.refreshScheduled(() => execution.isCancelled());
          }
        );
      }

      await api.commands.register('guyantools.feed-aggregator.summary', async () => {
        return store.getWidgetSummary();
      });

      await api.commands.register(
        'guyantools.feed-aggregator.refresh-all',
        async (_payload, execution) => {
          const result = await store.refreshAll({
            isCancelled: () => execution.isCancelled(),
            onProgress: (progress, message) => {
              void execution.reportProgress({ progress, message });
            },
          });
          return {
            ...(await store.getWidgetSummary()),
            refreshed: result,
          };
        }
      );

      await api.commands.register('guyantools.feed-aggregator.refresh-source', async (payload) => {
        const sourceId = String((payload as { sourceId?: string } | undefined)?.sourceId ?? '');
        return store.refreshSource(sourceId);
      });
    }

    if (signal.aborted) return;

    disposeViews = registerRemoteWidgets(api, {
      digest: async () => (await import('../widgets/digest')).createDigest(store),
      'source-digest': async () =>
        (await import('../widgets/source-digest')).createDigest(store, true),
      'page:main': async () => (await import('./ui/main')).createMainPage(store),
    });

    if (signal.aborted) return;
    await api.lifecycle.ready();
  } catch (error) {
    close();
    throw error;
  }
};
