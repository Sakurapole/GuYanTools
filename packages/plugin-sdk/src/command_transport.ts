import { validateCommandProgress, type PluginCommandProgress } from './commands.js';
import type { PluginRuntimeInvoke, PluginRuntimeSubscribe } from './runtime.js';

/** Functions stay live across the isolated preload bridge. */
export interface PluginCommandExecution {
  isCancelled(): boolean;
  onCancel(listener: () => void): () => void;
  reportProgress(update: PluginCommandProgress): void;
}

type Handler = (payload: unknown, execution: PluginCommandExecution) => unknown;

export function createCommandTransport(
  invoke: PluginRuntimeInvoke,
  subscribe?: PluginRuntimeSubscribe
) {
  const handlers = new Map<string, Handler>();
  const active = new Map<string, () => void>();

  const unsubscribeCancel = subscribe?.('plugin-runtime:command:cancel', (message) => {
    const requestId = (message as { requestId?: unknown })?.requestId;
    if (typeof requestId === 'string') active.get(requestId)?.();
  });
  const unsubscribeInvoke = subscribe?.('plugin-runtime:command:invoke', async (message) => {
    const input = message as { requestId?: unknown; commandId?: unknown; payload?: unknown };
    const requestId = input?.requestId;
    if (
      typeof requestId !== 'string' ||
      !requestId ||
      active.has(requestId) ||
      typeof input.commandId !== 'string'
    )
      return;
    const handler = handlers.get(input.commandId);
    if (!handler) return;

    const listeners = new Set<() => void>();
    let cancelled = false;
    const cancel = () => {
      active.delete(requestId);
      cancelled = true;
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          /* A plugin callback cannot prevent other cleanup. */
        }
      }
      listeners.clear();
    };
    active.set(requestId, cancel);
    const execution: PluginCommandExecution = {
      isCancelled: () => cancelled,
      onCancel(listener) {
        if (cancelled) listener();
        else if (active.get(requestId) === cancel) listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      reportProgress(update) {
        if (active.get(requestId) !== cancel) return;
        validateCommandProgress(update);
        void invoke('plugin-runtime:commands:progress', requestId, update).catch((): void => undefined);
      },
    };
    let response;
    try {
      const result = await handler(input.payload, execution);
      response = { ok: true, result };
    } catch (error) {
      response = {
        ok: false,
        error: {
          code: 'INTERNAL',
          message: error instanceof Error ? error.message : String(error),
          retryable: false,
        },
      };
    } finally {
      listeners.clear();
      if (!cancelled) active.delete(requestId);
    }
    if (cancelled) return;
    // The runtime may be torn down while a response is in flight.
    await invoke('plugin-runtime:commands:respond', requestId, response).catch((): void => undefined);
  });

  return {
    set(commandId: string, handler: Handler) {
      handlers.set(commandId, handler);
    },
    dispose() {
      unsubscribeInvoke?.();
      unsubscribeCancel?.();
      handlers.clear();
      for (const cancel of active.values()) cancel();
    },
  };
}
