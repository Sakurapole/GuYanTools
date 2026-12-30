// Bundled as guest code. Only strings and scalar timer values cross the VM boundary.
import {
  createPluginApi,
  type PluginRuntimeContext,
  type PooledPluginActivation,
} from '@guyantools/plugin-sdk';
import type { WorkerInbound } from '../../contracts/plugin_execution';
import type { PluginLogLevel } from '../../contracts/plugin_runtime_logs';
import { formatWorkerConsole, workerConsoleLevels } from './worker_console';

declare function sendRequest(json: string): void;
declare function sendConsole(level: PluginLogLevel, message: string): void;
declare function scheduleTimer(id: number, delay: number): void;
declare function cancelTimer(id: number): void;
declare function resolveUrl(value: string, base?: string): string;

const callbacks = new Map<number, () => void>();
const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
const listeners = new Map<string, Set<(payload: unknown) => void>>();
let sequence = 0;

function schedule(callback: () => void, delay = 0) {
  if (callbacks.size >= 128) throw new Error('QUOTA_EXCEEDED');
  const id = ++sequence;
  scheduleTimer(id, Number(delay));
  callbacks.set(id, callback);
  return id;
}

Object.assign(globalThis, {
  console: Object.fromEntries(Object.entries(workerConsoleLevels).map(([method, level]) => [
    method,
    (...args: unknown[]) => sendConsole(level, formatWorkerConsole(args)),
  ])),
  setTimeout: schedule,
  clearTimeout(id: number) {
    callbacks.delete(id);
    cancelTimer(id);
  },
  queueMicrotask(callback: () => void) {
    void Promise.resolve().then(callback);
  },
  URL: class {
    constructor(value: string, base?: string) {
      Object.assign(this, JSON.parse(resolveUrl(String(value), base)));
    }
    toString() {
      return (this as unknown as URL).href;
    }
  },
  TextEncoder: class {
    encode(text = '') {
      const bytes = unescape(encodeURIComponent(text));
      return Uint8Array.from(bytes, (char) => char.charCodeAt(0));
    }
  },
  structuredClone(value: unknown) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  },
});

const api = createPluginApi(
  (channel, ...args) =>
    new Promise((resolve, reject) => {
      if (pending.size >= 128) return reject(new Error('QUOTA_EXCEEDED'));
      const request = ++sequence;
      sendRequest(JSON.stringify({ channel, args, request }));
      pending.set(request, { resolve, reject });
    }),
  (channel, listener) => {
    const group = listeners.get(channel) ?? new Set();
    listeners.set(channel, group);
    group.add(listener);
    return () => group.delete(listener);
  }
);

const abortListeners = new Set<EventListenerOrEventListenerObject>();
const signal = {
  aborted: false,
  addEventListener(name: string, listener: EventListenerOrEventListenerObject) {
    if (name === 'abort') abortListeners.add(listener);
  },
  removeEventListener(name: string, listener: EventListenerOrEventListenerObject) {
    if (name === 'abort') abortListeners.delete(listener);
  },
  throwIfAborted() {
    if (this.aborted) throw new Error('STALE_CONTEXT');
  },
};

export function start(activate: PooledPluginActivation, json: string) {
  const context: PluginRuntimeContext = JSON.parse(json);
  Object.freeze(context.permissions);
  Promise.resolve(activate(api, Object.freeze(context), signal as unknown as AbortSignal)).catch(
    () => sendRequest('failure')
  );
}

export function receive(json: string) {
  const message: WorkerInbound | { type: 'timer'; id: number } = JSON.parse(json);
  if (message.type === 'timer') {
    const callback = callbacks.get(message.id);
    callbacks.delete(message.id);
    callback?.();
  } else if (message.type === 'reply') {
    const call = pending.get(message.request);
    pending.delete(message.request);
    if (message.ok === true) call?.resolve(message.result);
    else
      call?.reject(
        Object.assign(new Error(message.error), {
          code: message.error,
          retryable: message.retryable,
        })
      );
  } else if (message.type === 'notify') {
    for (const listener of listeners.get(message.channel) ?? []) listener(message.payload);
  } else if (message.type === 'stop') {
    signal.aborted = true;
    for (const listener of abortListeners) {
      const event = { type: 'abort' } as Event;
      if (typeof listener === 'function') listener(event);
      else listener.handleEvent(event);
    }
    abortListeners.clear();
  }
}
