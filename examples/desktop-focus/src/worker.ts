import type {
  PluginRuntimeApi,
  PluginRuntimeContext,
  PluginWidgetView,
  RemoteNode,
} from '@guyantools/plugin-sdk';

// The worker is shared. Track the view and acknowledgements per mounting.
interface Panel {
  revision: number;
  ack: number;
  visible: boolean;
  pending: boolean;
  sequence: number;
}
const style = `
  .meter { display:grid; gap:10px; align-content:center; color:inherit; font:inherit; }
  .line { display:flex; align-items:center; justify-content:space-between; gap:8px; }
  .number { font-size:26px; font-weight:650; font-variant-numeric:tabular-nums; }
  .track { display:flex; gap:4px; }
  .step { flex:1; height:6px; border-radius:3px; background:color-mix(in srgb,currentColor 12%,transparent); }
  .done { background:var(--gt-color-primary-action); }
  button {
    padding:7px 11px; border:1px solid var(--ui-button-primary-border, transparent);
    background:var(--ui-button-primary-bg, var(--gt-color-primary-action));
    color:var(--ui-button-primary-text, var(--gt-color-primary-action-text));
    border-radius:7px; cursor:pointer; font:inherit;
  }
  button:hover { background:var(--ui-button-primary-hover-bg, var(--gt-color-primary-action-hover)); }
  button:focus-visible {outline:2px solid currentColor;outline-offset:-3px;}
`;
function tree(count: number): RemoteNode {
  return {
    id: 1,
    tag: 'section',
    props: { class: 'meter' },
    children: [
      {
        id: 2,
        tag: 'div',
        props: { class: 'line' },
        children: [
          { id: 3, tag: 'strong', props: { class: 'number' }, text: count + ' / 8' },
          { id: 4, tag: 'button', text: '完成一次', events: { click: 1 } },
        ],
      },
      {
        id: 5,
        tag: 'div',
        props: { class: 'track' },
        children: Array.from({ length: 8 }, (_, i) => ({
          id: 6 + i,
          tag: 'span',
          props: { class: i < count ? 'step done' : 'step' },
        })),
      },
      {
        id: 14,
        tag: 'small',
        text: count >= 8 ? '已完成今日目标' : '距离今日目标还差 ' + (8 - count) + ' 次',
      },
    ],
  };
}
export async function activate(
  api: PluginRuntimeApi,
  _context: PluginRuntimeContext,
  signal: AbortSignal
) {
  const panels = new Map<string, Panel>();
  const day = () => new Date().toLocaleDateString('sv-SE');
  let date = day();
  const stored = (await api.storage.get('focus')) as { date: string; count: number } | null;
  let count =
    stored?.date === date && Number.isSafeInteger(stored.count) ? Math.max(0, stored.count) : 0;
  function syncDay() {
    const today = day();
    if (today !== date) {
      count = 0;
      date = today;
    }
  }
  function view(): PluginWidgetView {
    syncDay();
    return {
      value: count + ' / 8',
      progress: Math.min(100, count * 12.5),
      message: count >= 8 ? '今日目标已完成' : '今天完成的专注次数',
    };
  }
  function paint(sessionId: string) {
    const panel = panels.get(sessionId);
    if (!panel || !panel.visible || signal.aborted) return;
    if (panel.revision > panel.ack) {
      panel.pending = true;
      return;
    }
    panel.pending = false;
    syncDay();
    const revision = ++panel.revision;
    void api.remoteUI
      .send({ type: 'snapshot', sessionId, revision, root: tree(count), css: style })
      .catch(() => panels.delete(sessionId));
  }
  let queue = Promise.resolve();
  async function finish() {
    queue = queue
      .catch(() => {})
      .then(async () => {
        signal.throwIfAborted();
        syncDay();
        await api.storage.set('focus', { date, count: count + 1 });
        count++;
        for (const id of panels.keys()) paint(id);
        // A separate declarative desktop panel may also be pinned. Refresh
        // it only when the count changes, without a polling timer.
        await api.widgets.refresh('summary').catch(() => {});
      });
    await queue;
    return view();
  }
  const unsubscribe = api.remoteUI.onMessage((message) => {
    const id = message.sessionId;
    if (message.type === 'mount' && message.widgetId === 'focus') {
      panels.set(id, {
        revision: 0,
        ack: 0,
        pending: false,
        sequence: 0,
        visible: message.visible,
      });
      paint(id);
      return;
    }
    const panel = panels.get(id);
    if (!panel) return;
    if (message.type === 'dispose') panels.delete(id);
    else if (message.type === 'ack') {
      panel.ack = message.revision;
      if (panel.pending) paint(id);
    } else if (message.type === 'resync') {
      panel.ack = panel.revision;
      paint(id);
    } else if (message.type === 'visibility') {
      panel.visible = message.visible;
      if (panel.visible) paint(id);
    } else if (
      panel.visible &&
      message.type === 'event' &&
      message.nodeId === 4 &&
      message.bindingId === 1 &&
      message.name === 'click' &&
      message.sequence > panel.sequence
    ) {
      panel.sequence = message.sequence;
      void finish().catch(() => {
        if (panels.has(id)) paint(id);
      });
    }
  });
  signal.addEventListener(
    'abort',
    () => {
      unsubscribe();
      panels.clear();
    },
    { once: true }
  );
  await api.commands.register('org.example.desktop-focus.summary', async () => view());
  await api.commands.register('org.example.desktop-focus.finish', finish);
  await api.lifecycle.ready();
}
