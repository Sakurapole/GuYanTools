import { inject, reactive, readonly, type App, type Component, type InjectionKey } from 'vue';
import type { PluginRuntimeApi } from './contracts.js';
import { REMOTE_UI_LIMITS as limits, validateRemoteCss } from './remote_ui.js';
import type {
  RemoteContext,
  RemoteFrame,
  RemoteHostMessage,
  RemoteInput,
  RemoteOperation,
  RemoteWorkerApi,
} from './remote_ui.js';
import { createWidgetRenderer } from './remote_vue_renderer.js';

type WidgetModule = { default: Component; css?: string };
type Mount = Extract<RemoteHostMessage, { type: 'mount' }>;
const widgetKey: InjectionKey<RemoteContext> = Symbol('Remote widget context');

export function useWidget(): RemoteContext {
  const context = inject(widgetKey);
  if (!context) throw new Error('useWidget() requires a remote widget setup context');
  return context;
}

const encoder = new TextEncoder();
const bytes = (frame: RemoteFrame) => encoder.encode(JSON.stringify(frame)).length;
const interval = Math.ceil(1000 / limits.batchesPerSecond);

function createSession(transport: RemoteWorkerApi, mount: Mount, forget: () => void) {
  const { type, version, ...initial } = mount;
  const context = reactive(initial);
  const { sessionId } = context;
  let app: App | undefined;
  let css: string | undefined;
  let closed = false;
  let sequence = 0;
  let revision = 0;
  let confirmed = 0;
  let nextSend = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let snapshot = true;
  const pending: RemoteOperation[] = [];
  const invocations: Extract<RemoteOperation, { op: 'invoke' }>[] = [];
  const writes = new Map<string, number>();
  // Session-local diagnostics stay off the wire and never trigger component updates.
  const stats = { received: 0, committed: 0, dropped: 0, merged: 0, resynced: 0 };
  const renderer = createWidgetRenderer(record, fail, () => !snapshot && !closed);

  function reset(full: boolean) {
    if (full) stats.dropped += pending.length;
    pending.length = 0;
    writes.clear();
    snapshot = full;
    if (full || closed) invocations.length = 0;
  }

  function dispose(defer = false) {
    if (closed) return;
    closed = true;
    forget();
    clearTimeout(timer);
    reset(false);
    if (defer) queueMicrotask(() => app?.unmount());
    else app?.unmount();
  }

  function fail(error: unknown) {
    if (closed) return;
    // Vue can call errorHandler while mounting or patching. Finish the stack before unmounting.
    const message = error instanceof Error ? error.message : String(error);
    dispose(true);
    void transport
      .send({ type: 'error', sessionId, message: message.slice(0, 512) })
      .catch(() => {});
  }

  function record(operation: RemoteOperation) {
    if (closed) return;
    if (operation.op === 'invoke') {
      if (!context.visible || !context.interactive || invocations.length >= 16) return false;
      invocations.push(operation);
      schedule();
      return true;
    }
    if (snapshot) return;
    if (!context.visible || pending.length >= limits.nodes) {
      reset(true);
    } else if (
      operation.op === 'setProperty' ||
      operation.op === 'setText' ||
      operation.op === 'bind'
    ) {
      const key = `${operation.nodeId}:${operation.op}:${operation.op === 'setText' ? '' : operation.name}`;
      const index = writes.get(key);
      if (index !== undefined) {
        stats.merged++;
        pending[index] = operation;
        return;
      }
      writes.set(key, pending.length);
      pending.push(operation);
    } else {
      // Never move a write across a detach / reinsert of the same node.
      writes.clear();
      pending.push(operation);
    }
    schedule();
  }

  function schedule() {
    if (
      closed ||
      !app ||
      !context.visible ||
      timer !== undefined ||
      (!snapshot && !pending.length && !invocations.length)
    )
      return;
    if (revision - confirmed >= limits.inFlight) return;
    timer = setTimeout(flush, Math.max(0, nextSend - Date.now()));
  }

  function flush() {
    timer = undefined;
    if (closed || !context.visible) return;
    try {
      const calls = invocations.filter(({ nodeId }) => renderer.has(nodeId));
      invocations.splice(0, invocations.length, ...calls);
      if (!snapshot && !pending.length && !calls.length) return;
      const baseRevision = revision++;
      let frame: RemoteFrame = {
        type: 'patch',
        sessionId,
        baseRevision,
        revision,
        operations: [...pending, ...calls],
      };
      if (snapshot || frame.operations.length > limits.nodes || bytes(frame) > limits.patchBytes) {
        if (baseRevision > 0) stats.resynced++;
        frame = {
          type: 'snapshot',
          sessionId,
          revision,
          root: renderer.snapshot(),
          ...(css && { css }),
        };
        if (bytes(frame) > limits.snapshotBytes)
          throw new Error('Remote widget snapshot too large');
      } else {
        invocations.length = 0;
      }
      reset(false);
      nextSend = Date.now() + interval;
      void transport.send(frame).catch(fail);
      if (invocations.length) schedule();
    } catch (error) {
      fail(error);
    }
  }

  async function start(module: Promise<WidgetModule>) {
    try {
      const widget = await module;
      if (closed) return;
      css = widget.css;
      if (css !== undefined) validateRemoteCss(css);
      app = renderer.createApp(widget.default);
      app.provide(widgetKey, readonly(context));
      app.config.errorHandler = fail;
      app.mount(renderer.root);
      flush();
    } catch (error) {
      fail(error);
    }
  }

  function receive(input: RemoteInput) {
    if (closed) return;
    stats.received++;
    switch (input.type) {
      case 'dispose':
        return dispose();
      case 'resize': {
        const { width, height, colSpan, rowSpan } = input;
        Object.assign(context, { width, height, colSpan, rowSpan });
        break;
      }
      case 'visibility':
        context.visible = input.visible;
        context.interactive = input.interactive;
        if (!input.visible) reset(true);
        if (!input.interactive) invocations.length = 0;
        schedule();
        break;
      case 'event':
        if (
          !context.visible ||
          !context.interactive ||
          !Number.isSafeInteger(input.sequence) ||
          input.sequence <= sequence
        ) {
          stats.dropped++;
          return;
        }
        sequence = input.sequence;
        if (!renderer.dispatch(input)) stats.dropped++;
        break;
      case 'ack':
      case 'resync':
        if (
          !Number.isSafeInteger(input.revision) ||
          input.revision < 0 ||
          input.revision > revision
        )
          return;
        if (input.type === 'resync') {
          // A replacement snapshot supersedes even lost frames that cannot be acknowledged.
          confirmed = revision;
          reset(true);
        } else {
          if (input.revision !== confirmed + 1) return;
          confirmed = input.revision;
          stats.committed++;
        }
        schedule();
        break;
    }
  }
  function appearance(update: Partial<Pick<RemoteContext, 'theme' | 'locale'>>) {
    if (!closed) Object.assign(context, update);
  }
  return { start, receive, dispose, fail, stats, appearance };
}

export function registerRemoteWidgets(
  api: PluginRuntimeApi,
  modules: Record<string, () => Promise<WidgetModule>>
): () => void {
  const transport = api.remoteUI;
  const cache = new Map<string, Promise<WidgetModule>>();
  const sessions = new Map<string, ReturnType<typeof createSession>>();
  const unsubscribe = transport.onMessage((message) => {
    const { sessionId } = message;
    const current = sessions.get(sessionId);
    if (message.type !== 'mount') {
      try {
        current?.receive(message);
      } catch (error) {
        current?.fail(error);
      }
      return;
    }
    if (current) return;
    const session = createSession(transport, message, () => sessions.delete(sessionId));
    sessions.set(sessionId, session);
    const { widgetId } = message;
    if (message.version !== 1 || !Object.hasOwn(modules, widgetId)) {
      session.fail(new Error('Unsupported remote widget or protocol version'));
      return;
    }
    let module = cache.get(widgetId);
    if (!module) {
      module = Promise.resolve().then(modules[widgetId]);
      cache.set(widgetId, module);
      void module.catch(() => cache.delete(widgetId));
    }
    void session.start(module);
  });
  const offTheme = api.ui.onThemeChanged(({ mode }) => {
    for (const session of sessions.values()) session.appearance({ theme: mode });
  });
  const offLocale = api.i18n.onLocaleChanged((locale) => {
    for (const session of sessions.values()) session.appearance({ locale });
  });
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    unsubscribe();
    offTheme();
    offLocale();
    for (const session of sessions.values()) session.dispose();
    cache.clear();
  };
}
