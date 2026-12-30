import type {
  PluginRuntimeApi,
  PluginRuntimeContext,
  RemoteNode,
  RemoteOperation,
  RemoteFrame,
  RemoteContext,
} from '@guyantools/plugin-sdk';
import { Studio, changes } from './studio';
import css from './studio.css?raw';

class Session {
  readonly studio = new Studio();
  visible: boolean;
  interactive: boolean;
  revision = 0;
  ack = 0;
  sequence = 0;
  next = 0;
  pending = true;
  timer?: ReturnType<typeof setTimeout>;
  sent?: RemoteNode;
  constructor(m: RemoteContext) {
    this.visible = m.visible;
    this.interactive = m.interactive;
  }
  dispose() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.studio.calls = [];
  }
}
export async function activate(
  api: PluginRuntimeApi,
  context: Readonly<PluginRuntimeContext>,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const sessions = new Map<string, Session>();
  function drop(id: string) {
    sessions.get(id)?.dispose();
    sessions.delete(id);
  }
  function schedule(sessionId: string, s: Session) {
    if (!s.visible || !s.pending || s.timer !== undefined || (s.sent && s.ack !== s.revision))
      return;
    s.timer = setTimeout(
      () => {
        s.timer = undefined;
        if (!s.visible || signal.aborted || sessions.get(sessionId) !== s) return;
        s.pending = false;
        const root = s.studio.view();
        const operations: RemoteOperation[] = [];
        if (s.sent) {
          changes(s.sent, root, operations);
          operations.push(...s.studio.calls.splice(0));
          if (!operations.length) return;
        }
        const baseRevision = s.revision;
        const revision = ++s.revision;
        const frame: RemoteFrame = s.sent
          ? { type: 'patch', sessionId, revision, baseRevision, operations }
          : { type: 'snapshot', sessionId, revision, root, css };
        s.sent = root;
        s.next = Date.now() + 42;
        void api.remoteUI.send(frame).catch(() => {
          if (sessions.get(sessionId) !== s) return;
          drop(sessionId);
          void api.remoteUI
            .send({ type: 'error', sessionId, message: '映线编辑器无法同步，请重新打开。' })
            .catch(() => {});
        });
      },
      Math.max(0, s.next - Date.now())
    );
  }
  const off = api.remoteUI.onMessage((m) => {
    const { sessionId: id } = m;
    if (signal.aborted) return;
    if (m.type === 'mount') {
      if (
        m.version !== 1 ||
        m.pluginId !== context.pluginId ||
        m.widgetId !== 'page:studio' ||
        sessions.has(id)
      )
        return;
      const session = new Session(m);
      sessions.set(id, session);
      schedule(id, session);
      return;
    }
    const s = sessions.get(id);
    if (!s) return;
    switch (m.type) {
      case 'dispose':
        drop(id);
        return;
      case 'visibility':
        if (!m.visible) s.dispose();
        s.visible = m.visible;
        s.interactive = m.interactive;
        break;
      case 'ack':
        if (m.revision !== s.revision) return;
        s.ack = m.revision;
        break;
      case 'resync':
        s.sent = undefined;
        s.pending = true;
        s.studio.calls = [];
        break;
      case 'event':
        if (!s.visible || !s.interactive || m.sequence <= s.sequence) return;
        s.sequence = m.sequence;
        s.studio.handle(m);
        s.pending = true;
        break;
      default:
        return;
    }
    schedule(id, s);
  });
  const dispose = () => {
    off();
    for (const id of sessions.keys()) drop(id);
  };
  signal.addEventListener('abort', dispose, { once: true });
  try {
    await api.lifecycle.ready();
  } catch (e) {
    signal.removeEventListener('abort', dispose);
    dispose();
    throw e;
  }
}
