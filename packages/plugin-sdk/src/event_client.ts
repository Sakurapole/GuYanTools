import type { PluginRuntimeApi } from './contracts.js';
import { isPluginEventName, type PluginEventEnvelope, type PluginEventName } from './events.js';
import type { PluginRuntimeInvoke, PluginRuntimeSubscribe } from './runtime.js';

/** One host subscription per runtime/name even with multiple independent views. */
export function createPluginEvents(
  invoke: PluginRuntimeInvoke,
  subscribe?: PluginRuntimeSubscribe
): PluginRuntimeApi['events'] {
  type Handler = (event: PluginEventEnvelope) => void;
  const listeners = new Map<PluginEventName, Set<Handler>>();
  let detach: (() => void) | undefined;
  return {
    on(name, listener) {
      if (!isPluginEventName(name) || typeof listener !== 'function' || !subscribe) {
        throw new Error('PLUGIN_EVENT_INVALID');
      }
      let handlers = listeners.get(name);
      if (!handlers) {
        handlers = new Set();
        listeners.set(name, handlers);
        detach ??= subscribe('plugin-runtime:events:delivery', (input) => {
          const event = input as PluginEventEnvelope;
          for (const next of listeners.get(event?.name) ?? []) {
            try {
              next(event);
            } catch {
              console.error('PLUGIN_EVENT_LISTENER_FAILED', event.name);
            }
          }
        });
        void invoke('plugin-runtime:events:subscribe', name).catch(() => {
          if (listeners.get(name) === handlers) listeners.delete(name);
          if (!listeners.size) {
            detach?.();
            detach = undefined;
          }
          console.warn('PLUGIN_EVENT_SUBSCRIBE_DENIED', name);
        });
      }
      const wrapper: Handler = (event) => (listener as Handler)(event);
      handlers.add(wrapper);
      return () => {
        if (!handlers.delete(wrapper) || handlers.size || listeners.get(name) !== handlers) return;
        listeners.delete(name);
        void invoke('plugin-runtime:events:unsubscribe', name).catch((): void => undefined);
        if (!listeners.size) {
          detach?.();
          detach = undefined;
        }
      };
    },
  };
}
