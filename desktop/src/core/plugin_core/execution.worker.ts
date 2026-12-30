import { createPluginApi, type PooledPluginActivation } from '@guyantools/plugin-sdk';
import { formatWorkerConsole, workerConsole, workerConsoleLevels } from './worker_console';

import {
  EXECUTION_PROTOCOL,
  MAX_PENDING_WORKER_CALLS,
  WORKER_RPC_TIMEOUT_MS,
  PLUGIN_PROCESS_RPC_TIMEOUT_MS,
  type WorkerBootstrap,
  type WorkerInbound,
  type WorkerOutbound,
} from '@/contracts/plugin_execution';
// The platform transfers the private port before plugin evaluation. Calls carry no identity.
type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerBootstrap>) => void) | null;
};
scope.onmessage = async ({ ports: [port], data: { source, context, protocol } }) => {
  scope.onmessage = null;
  if (protocol !== EXECUTION_PROTOCOL || !port) throw new Error('RUNTIME_INCOMPATIBLE');
  // Reduce ambient surface for reviewed L1 modules. The opaque origin, request filter
  // and CSP are host-enforced; hiding APIs alone is not an L2 sandbox.
  for (const name of [
    'Worker',
    'SharedWorker',
    'BroadcastChannel',
    'WebSocket',
    'WebTransport',
    'XMLHttpRequest',
    'EventSource',
    'fetch',
    'indexedDB',
    'caches',
    'importScripts',
  ]) {
    Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false });
  }
  Object.freeze(context.permissions);
  const abort = new AbortController();
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const pending = new Map<number, Pending>();
  const post: (message: WorkerOutbound) => void = port.postMessage.bind(port);
  const log = workerConsole(post);
  for (const method of Object.keys(workerConsoleLevels) as Array<keyof typeof workerConsoleLevels>) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      if (!abort.signal.aborted) log(workerConsoleLevels[method], formatWorkerConsole(args));
    };
  }
  let sequence = 0;
  const api = createPluginApi(
    (channel, ...args) =>
      new Promise((resolve, reject) => {
        if (abort.signal.aborted || pending.size >= 128) return reject(new Error('RUNTIME_BUSY'));
        if (abort.signal.aborted) return reject(new Error('STALE_CONTEXT'));
        if (pending.size >= MAX_PENDING_WORKER_CALLS) return reject(new Error('QUOTA_EXCEEDED'));
        const request = ++sequence;
        const requestTimeout =
          channel === 'plugin-runtime:process:run'
            ? PLUGIN_PROCESS_RPC_TIMEOUT_MS
            : WORKER_RPC_TIMEOUT_MS;
        const deadline = Date.now() + requestTimeout;
        const timer = setTimeout(() => {
          pending.delete(request);
          reject(new Error('PLUGIN_REQUEST_TIMEOUT'));
        }, requestTimeout);
        pending.set(request, { resolve, reject, timer });
        try {
          post({ type: 'invoke', request, deadline, channel, args });
        } catch (e) {
          clearTimeout(timer);
          pending.delete(request);
          reject(e);
        }
      }),
    (channel, listener) => {
      const set = listeners.get(channel) ?? new Set();
      listeners.set(channel, set);
      set.add(listener);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(channel);
      };
    }
  );
  port.onmessage = ({ data }: MessageEvent<WorkerInbound>) => {
    if (data.type === 'stop') {
      abort.abort();
      for (const call of pending.values()) {
        clearTimeout(call.timer);
        call.reject(new Error('STALE_CONTEXT'));
      }
      pending.clear();
      listeners.clear();
      port.close();
      return;
    }
    if (data.type === 'ping') {
      post({ type: 'pong', id: data.id });
      return;
    }
    if (data.type === 'reply') {
      const call = pending.get(data.request);
      if (!call) return;
      pending.delete(data.request);
      clearTimeout(call.timer);
      if (data.ok === true) call.resolve(data.result);
      else {
        const detail =
          typeof data.error === 'string'
            ? data.error
            : data.error &&
                typeof data.error === 'object' &&
                ('code' in data.error || 'message' in data.error)
              ? String(
                  (data.error as { code?: unknown; message?: unknown }).code ??
                    (data.error as { message?: unknown }).message
                )
              : 'TOOL_FAILED';
        call.reject(Object.assign(new Error(detail), { code: detail, retryable: data.retryable }));
      }
    } else if (data.type === 'notify') {
      for (const listener of listeners.get(data.channel) ?? []) listener(data.payload);
    }
  };
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const module = (await import(/* @vite-ignore */ url)) as { activate?: PooledPluginActivation };
    if (typeof module.activate !== 'function') throw new Error('Missing activate');
    if (!abort.signal.aborted) await module.activate(api, Object.freeze(context), abort.signal);
  } catch {
    if (!abort.signal.aborted) post({ type: 'failure', code: 'PLUGIN_ACTIVATION_FAILED' });
  } finally {
    URL.revokeObjectURL(url);
  }
};
