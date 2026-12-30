import {
  applyRemoteFrame,
  REMOTE_UI_LIMITS,
  type RemoteComponentInvocation,
  type RemoteFrame,
  type RemoteHostApi,
  type RemoteInput,
  type RemoteMountInput,
  type RemoteSize,
  type RemoteTree,
} from '@guyantools/plugin-sdk';
import { remoteWidgetDom } from './remote_widget_dom';

// A host-only envelope on the existing frame channel. Worker frames still go
// through applyRemoteFrame; the shell never binds to worker session IDs.
export type ConnectionState = 'connected' | 'frozen' | 'waking' | 'detached' | 'confirm' | 'stale';
interface Connection {
  type: 'connection';
  sessionId: string;
  state: ConnectionState;
  tree?: RemoteTree;
  committedAt?: number;
  stale?: boolean;
}

// A single preload callback per window avoids sending each frame through contextBridge N times.
// Dispatch only to the bound instance. A snapshot can race the mount result over IPC.
type Receiver = (frame: RemoteFrame) => void;
function frameHub(api: RemoteHostApi) {
  const receivers = new Map<string, Receiver>();
  const early = new Map<string, RemoteFrame[]>();
  let waiting = 0;
  const off = api.onRemoteWidgetFrame((frame) => {
    const receive = receivers.get(frame.sessionId);
    if (receive) return receive(frame);
    if (!waiting) return;
    const frames = early.get(frame.sessionId) ?? [];
    if (!frames.length && early.size >= waiting + 4) return;
    if (frames.length < REMOTE_UI_LIMITS.inFlight + 1) frames.push(frame);
    early.set(frame.sessionId, frames);
  });
  return (receive: Receiver) => {
    waiting++;
    let id: string | undefined;
    return {
      bind(key: string) {
        id = key;
        receivers.set(key, receive);
        waiting--;
        const frames = early.get(key) ?? [];
        early.delete(key);
        if (!waiting) early.clear();
        frames.forEach(receive);
      },
      close() {
        if (id) receivers.delete(id);
        else waiting--;
        if (!waiting) early.clear();
        if (!waiting && !receivers.size) {
          off();
          hubs.delete(api);
        }
      },
    };
  };
}
const hubs = new WeakMap<RemoteHostApi, ReturnType<typeof frameHub>>();

export function remoteWidgetSession(
  root: ShadowRoot,
  api: RemoteHostApi & Partial<import('./motion/binding').MotionHost>,
  status: (state: 'ready' | 'error', reason?: 'upgrade' | 'unavailable' | 'disabled') => void,
  onConnection?: (state: ConnectionState, committedAt?: number) => void,
  headerAction?: ShadowRoot
) {
  const metrics = { received: 0, committed: 0, dropped: 0, merged: 0, resyncs: 0 };
  let dom: ReturnType<typeof remoteWidgetDom> | undefined;
  let unsubscribe: (() => void) | undefined;
  let sessionId: string | undefined;
  let size: RemoteSize;
  let visible = true;
  let interactive = true;
  let closed = false;
  let sequence = 0;
  let connection: ConnectionState = 'connected';
  let rebind = false;
  let paint = 0;
  let syncing = false;
  let committed: RemoteTree | undefined;
  let pending: RemoteTree | undefined;
  const revisions: number[] = [];
  const invocations: RemoteComponentInvocation[] = [];
  let timeout: number | undefined;
  function watchFirstFrame() {
    window.clearTimeout(timeout);
    if (!committed && !closed && visible && connection !== 'detached')
      timeout = window.setTimeout(fail, 15000);
  }

  function dispose() {
    if (closed) return;
    closed = true;
    unsubscribe?.();
    cancelAnimationFrame(paint);
    dom?.dispose();
    window.clearTimeout(timeout);
    committed = pending = undefined;
    if (sessionId) void api.sendRemoteWidget({ type: 'dispose', sessionId }).catch(() => {});
  }
  function fail() {
    if (closed) return;
    dispose();
    status('error');
  }
  function send(message: RemoteInput) {
    if (!closed) void api.sendRemoteWidget(message).catch(fail);
  }
  function resync() {
    if (!sessionId || syncing) return;
    syncing = true;
    metrics.resyncs++;
    pending = undefined;
    revisions.length = 0;
    invocations.length = 0;
    cancelAnimationFrame(paint);
    paint = 0;
    send({ type: 'resync', sessionId, revision: committed?.revision ?? 0 });
  }
  function commit() {
    paint = 0;
    if (!pending || !sessionId || closed) return;
    try {
      dom!.render(pending, rebind);
      rebind = false;
      committed = pending;
      window.clearTimeout(timeout);
      pending = undefined;
      metrics.committed++;
      status('ready');
      for (const revision of revisions.splice(0)) send({ type: 'ack', sessionId, revision });
      for (const invocation of invocations.splice(0)) void dom!.invoke(invocation).catch(() => {});
    } catch {
      fail();
    }
  }
  function transition(frame: Connection) {
    const { state, tree, committedAt } = frame;
    connection = state;
    if (state === 'frozen' || state === 'waking' || state === 'detached') {
      cancelAnimationFrame(paint);
      paint = 0;
      syncing = false;
      revisions.length = 0;
      invocations.length = 0;
      pending = committed = undefined;
      window.clearTimeout(timeout);
      if (state === 'frozen' && tree) {
        // Strip the old worker's listeners in place; even a cache hit on remount
        // is a display-only tree. It never produces an ACK for the old revision.
        try {
          committed = applyRemoteFrame(undefined, {
            type: 'snapshot',
            sessionId: frame.sessionId,
            ...tree,
          });
          dom!.render(committed);
          status('ready');
        } catch {
          return fail();
        }
      } else if (state === 'waking') {
        rebind = true;
        watchFirstFrame();
      } else if (state === 'detached') dom?.clear();
    }
    const active = interactive && state !== 'waking' && state !== 'detached';
    dom?.state(visible, active, active && state !== 'frozen');
    onConnection?.(frame.stale ? 'stale' : state, committedAt);
  }
  function receive(frame: RemoteFrame | Connection) {
    if (closed) return;
    if (!sessionId || frame.sessionId !== sessionId) return;
    if (frame.type === 'connection') return transition(frame);
    metrics.received++;
    if (frame.type === 'error') return fail();
    const previous = pending ?? committed;
    if (
      (previous && frame.revision <= previous.revision) ||
      (syncing && frame.type !== 'snapshot')
    ) {
      metrics.dropped++;
      return;
    }
    try {
      if (revisions.length >= REMOTE_UI_LIMITS.inFlight) return resync();
      pending = applyRemoteFrame(previous, frame);
      if (frame.type === 'snapshot') invocations.length = 0;
      else if (interactive && visible)
        invocations.push(...frame.operations.filter((op) => op.op === 'invoke'));
      syncing = false;
      if (revisions.length) metrics.merged++;
      revisions.push(frame.revision);
      if (visible) paint ||= requestAnimationFrame(commit);
      else resync();
    } catch {
      metrics.dropped++;
      if (syncing || (!previous && frame.type === 'snapshot')) fail();
      else resync();
    }
  }
  function state(show: boolean, enabled: boolean) {
    const changed = visible !== show || interactive !== enabled;
    const visibilityChanged = visible !== show;
    visible = show;
    if (visibilityChanged) watchFirstFrame();
    interactive = enabled;
    if (closed || !sessionId || !changed) return;
    // Flush final input before blocking the worker and restore focus after enabling it.
    if (!interactive || !visible) {
      invocations.length = 0;
      dom?.state(visible, false);
    }
    send({ type: 'visibility', sessionId, visible, interactive });
    if (interactive && connection !== 'waking' && connection !== 'detached')
      dom?.state(visible, true, connection !== 'frozen');
    // A hidden window may suspend RAF entirely. Discard any outstanding paint
    // and let the worker send one current snapshot on return.
    if (!visible && pending) resync();
  }
  function resize(next: RemoteSize) {
    if (
      size &&
      size.width === next.width &&
      size.height === next.height &&
      size.rowSpan === next.rowSpan &&
      size.colSpan === next.colSpan
    )
      return;
    size = next;
    if (sessionId) send({ type: 'resize', sessionId, ...next });
  }
  async function mount(input: RemoteMountInput): Promise<string | undefined> {
    size = input;
    try {
      const hub = hubs.get(api) ?? frameHub(api);
      hubs.set(api, hub);
      const subscription = hub(receive);
      unsubscribe = subscription.close;
      watchFirstFrame();
      const id = await api.mountRemoteWidget(input);
      if (closed) {
        await api.sendRemoteWidget({ type: 'dispose', sessionId: id });
        return id;
      }
      sessionId = id;
      dom = remoteWidgetDom(
        root,
        api,
        id,
        (event) => {
          if (connection === 'waking' || connection === 'detached') return;
          if (connection === 'confirm') {
            connection = 'connected';
            onConnection?.(connection);
          }
          send({ ...event, type: 'event', sequence: ++sequence, sessionId: id });
        },
        headerAction
      );
      dom.state(visible, interactive);
      if (!visible || !interactive) send({ type: 'visibility', sessionId, visible, interactive });
      if (size !== input) send({ type: 'resize', sessionId, ...size });
      subscription.bind(id);
      return id;
    } catch (error) {
      if (closed) return undefined;
      const reason = String(error);
      if (/RUNTIME_INCOMPATIBLE|ISOLATION_UNAVAILABLE|PLUGIN_POOL_DISABLED/.test(reason)) {
        dispose();
        status(
          'error',
          reason.includes('PLUGIN_POOL_DISABLED')
            ? 'disabled'
            : reason.includes('ISOLATION_UNAVAILABLE')
              ? 'unavailable'
              : 'upgrade'
        );
      } else fail();
      return undefined;
    }
  }
  return { mount, resize, state, dispose, metrics, resync };
}
