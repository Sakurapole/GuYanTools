import {
  canRetryCommand,
  commandTimeoutMs,
  isCommandAllowed,
  validateCommandContributions,
  validateCommandPayload,
  validateCommandProgress,
  validateCommandResult,
  type PluginCommandContribution,
  type PluginCommandProgress,
  type PluginCommandSource,
} from '@guyantools/plugin-sdk';
import { normalizePluginError, PluginApiError } from './plugin_api_error';

export interface PluginCommandExecutionOptions {
  /** Trusted host metadata only. Never spread a plugin payload into these options. */
  source?: PluginCommandSource;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (update: PluginCommandProgress) => void;
  /** Represents a single requested retry. The router never replays an invocation on its own. */
  retry?: 'user' | 'automatic';
}

export interface PluginCommandExecutionContext {
  source?: PluginCommandSource;
  signal: AbortSignal;
  reportProgress: (update: PluginCommandProgress) => void;
}

export type PluginCommandHandler = (
  payload: unknown,
  context: PluginCommandExecutionContext
) => Promise<unknown> | unknown;
export type PluginRuntimeCommandHandler = (input: {
  commandId: string;
  payload?: unknown;
}) => Promise<unknown>;

export interface PluginCommandRoute {
  pluginId: string;
  commandId: string;
  command: PluginCommandContribution;
  handler: PluginCommandHandler;
}

/**
 * Routes plugin commands to handlers registered by UI/worker runtimes.
 * Host-side commands stay namespaced under the owning plugin id.
 */
export class PluginCommandRouter {
  private readonly handlers = new Map<string, PluginCommandRoute>();
  private readonly runtimeHandlers = new Map<
    string,
    { pluginId: string; handler: PluginRuntimeCommandHandler }
  >();

  private readonly active = new Map<AbortController, string>();

  register(
    pluginId: string,
    declaration: string | PluginCommandContribution,
    handler: PluginCommandHandler
  ) {
    const command =
      typeof declaration === 'string' ? { id: declaration, title: declaration } : declaration;
    const commandId = command.id;
    if (!commandId.startsWith(pluginId + '.')) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_COMMAND_DENIED');
    }
    try {
      validateCommandContributions([command], pluginId);
    } catch (error) {
      throw normalizePluginError(error);
    }
    this.handlers.set(commandId, {
      pluginId,
      commandId,
      command: structuredClone(command),
      handler,
    });
  }

  unregisterPlugin(pluginId: string) {
    for (const [controller, owner] of this.active) {
      if (owner === pluginId)
        controller.abort(new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_DISABLED: ' + pluginId));
    }
    for (const [commandId, route] of this.handlers) {
      if (route.pluginId === pluginId) this.handlers.delete(commandId);
    }
    for (const [runtimeId, runtime] of this.runtimeHandlers) {
      if (runtime.pluginId === pluginId) this.runtimeHandlers.delete(runtimeId);
    }
  }

  registerRuntime(pluginId: string, runtimeId: string, handler: PluginRuntimeCommandHandler) {
    if (!runtimeId || !pluginId) {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_RUNTIME_INVALID');
    }
    this.runtimeHandlers.set(runtimeId, { pluginId, handler });
  }

  unregisterRuntime(runtimeId: string) {
    this.runtimeHandlers.delete(runtimeId);
  }

  async invokeRuntime(pluginId: string, commandId: string, payload?: unknown) {
    if (!commandId.startsWith(`${pluginId}.`)) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_COMMAND_DENIED');
    }
    const runtime = [...this.runtimeHandlers.values()].find(
      (candidate) => candidate.pluginId === pluginId
    );
    if (!runtime) {
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE');
    }
    return runtime.handler({ commandId, payload });
  }

  list(pluginId?: string): PluginCommandRoute[] {
    return [...this.handlers.values()].filter((route) => !pluginId || route.pluginId === pluginId);
  }

  has(commandId: string) {
    return this.handlers.has(commandId);
  }

  async execute(
    pluginId: string,
    commandId: string,
    payload?: unknown,
    timeoutOrOptions: number | PluginCommandExecutionOptions = {}
  ) {
    if (!commandId.startsWith(`${pluginId}.`) || commandId.length > 200) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_COMMAND_DENIED');
    }
    const route = this.handlers.get(commandId);
    if (!route) {
      throw new PluginApiError('PLUGIN_NOT_FOUND', `PLUGIN_COMMAND_NOT_FOUND: ${commandId}`);
    }
    if (route.pluginId !== pluginId) {
      throw new PluginApiError('OWNER_MISMATCH', 'PLUGIN_COMMAND_OWNER_MISMATCH');
    }

    const options =
      typeof timeoutOrOptions === 'number' ? { timeoutMs: timeoutOrOptions } : timeoutOrOptions;
    const { command } = route;
    if (!isCommandAllowed(command, options.source ?? 'public')) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_COMMAND_DENIED: ' + commandId);
    }
    if (options.retry !== undefined && !canRetryCommand(command, options.retry)) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_COMMAND_RETRY_DENIED: ' + commandId);
    }

    const caller = command.cancellable ? options.signal : undefined;
    const cancelled = () =>
      new PluginApiError('JOB_CANCELLED', 'PLUGIN_COMMAND_CANCELLED: ' + commandId);
    if (caller?.aborted) throw cancelled();
    const controller = new AbortController();
    const { signal } = controller;
    const cancel = () => controller.abort(cancelled());
    const reportProgress = (update: PluginCommandProgress) => {
      if (signal.aborted || !this.active.has(controller)) return;
      validateCommandProgress(update);
      options.onProgress?.(update);
    };
    let rejectOnAbort: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      validateCommandPayload(command, payload);
      const timeoutMs = commandTimeoutMs(command, options.timeoutMs);
      this.active.set(controller, pluginId);
      caller?.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(
        () =>
          controller.abort(new PluginApiError('INTERNAL', 'PLUGIN_COMMAND_TIMEOUT: ' + commandId)),
        timeoutMs
      );
      // Reject even if the runtime cannot stop its underlying work cooperatively.
      const result = await new Promise<unknown>((resolve, reject) => {
        rejectOnAbort = () => reject(signal.reason);
        signal.addEventListener('abort', rejectOnAbort, { once: true });
        Promise.resolve(route.handler(payload, { signal, reportProgress, source: options.source ?? 'public' })).then(resolve, reject);
      });
      signal.throwIfAborted();
      validateCommandResult(command, result);
      return { accepted: true, result };
    } catch (error) {
      throw normalizePluginError(error);
    } finally {
      clearTimeout(timer);
      if (rejectOnAbort) signal.removeEventListener('abort', rejectOnAbort);
      caller?.removeEventListener('abort', cancel);
      this.active.delete(controller);
    }
  }
}
