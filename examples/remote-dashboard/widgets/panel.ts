import type {
  PluginRuntimeApi,
  PluginRuntimeContext,
  RemoteNode,
  RemoteOperation,
} from '@guyantools/plugin-sdk';

const tasks = [
  { key: 'review', label: 'Review' },
  { key: 'follow-up', label: 'Follow up' },
  { key: 'plan', label: 'Plan' },
];
const css = `
  .tasks { font:inherit; color:inherit; font-variant-numeric:tabular-nums; }
  header, button { display:flex; align-items:center; justify-content:space-between; gap:4px; }
  header { font-size:12px; line-height:18px; white-space:nowrap; }
  small { overflow:hidden; text-overflow:ellipsis; opacity:.8; }
  ul { display:grid; gap:2px; list-style:none; margin:2px 0 0; padding:0; }
  button { width:100%; min-height:25px; padding:2px 7px; font:inherit; color:inherit;
    background:color-mix(in srgb, currentColor 8%, transparent); border:1px solid transparent;
    border-radius:6px; cursor:pointer; }
  button:hover { background:color-mix(in srgb, currentColor 16%, transparent); }
  button:focus-visible { outline:2px solid currentColor; outline-offset:-2px; }
  @container (max-height:105px) {
    header { line-height:15px; }
    ul { margin:0; gap:1px; }
    button { min-height:24px; padding:0 5px; font-size:12px; line-height:16px; }
  }
  @container (max-width:175px) { small { display:none; } }
  @container (min-height:160px) { ul { gap:6px; } button { min-height:38px; } }
  @container (min-width:330px) and (min-height:160px) {
    ul { grid-template-columns:repeat(3,1fr); margin-top:10px; }
    button { flex-direction:column; justify-content:center; min-height:90px; }
    b { font-size:22px; }
  }
  main.tasks { max-width:880px; margin:auto; padding:clamp(16px,5vw,56px); }
  main h1 { font-size:28px; margin:0 0 8px; }
  main p { margin:0 0 24px; opacity:.8; }
  main header { font-size:16px; }
  main ul { gap:12px; margin-top:18px; }
  main button { min-height:110px; padding:18px; border-radius:12px; }
  main b { color:var(--gt-color-primary,currentColor); font-size:26px; }
`;

interface Surface {
  id: string;
  // A page is a workspace overview, not a new durable counter per host-generated session.
  instance?: string;
  visible: boolean;
  interactive: boolean;
  revision: number;
  ack: number;
  sequence: number;
  sent: number[];
  resync: boolean;
}

const zero = () => tasks.map(() => 0);
const completed = (counts: number[]) =>
  'Completed: ' + counts.reduce((sum, value) => sum + value, 0);
const counter = (value: number) => value + '  +';
const buttonId = (index: number) => 4 + index * 4;
function taskRow(index: number, value: number): RemoteNode {
  const id = buttonId(index);
  const { key, label } = tasks[index];
  return {
    id: id + 1,
    tag: 'li',
    children: [
      {
        id,
        tag: 'button',
        props: {
          'data-action-key': 'finish:' + key,
          'aria-label': 'Finish task: ' + label,
          title: 'Finish task: ' + label,
        },
        events: { click: index + 1 },
        children: [
          { id: id + 2, tag: 'span', text: label },
          { id: id + 3, tag: 'b', text: counter(value) },
        ],
      },
    ],
  };
}

function view(surface: Surface, counts: number[], persistent: boolean): RemoteNode {
  const page = surface.instance === undefined;
  const children: RemoteNode[] = [];
  if (page)
    children.push(
      { id: 18, tag: 'h1', text: 'Daily tasks' },
      {
        id: 19,
        tag: 'p',
        text: 'Workspace totals include this page and all dashboard cards. Select a task to add one completion.',
      }
    );
  children.push(
    {
      id: 16,
      tag: 'header',
      children: [
        {
          id: 3,
          tag: 'strong',
          props: { role: 'status', 'aria-live': 'polite' },
          text: completed(counts),
        },
        {
          id: 2,
          tag: 'small',
          text: persistent ? (surface.instance ?? 'Workspace') : 'Session only',
        },
      ],
    },
    {
      id: 17,
      tag: 'ul',
      props: { 'aria-label': 'Recurring tasks' },
      children: counts.map((value, index) => taskRow(index, value)),
    }
  );
  return {
    id: 1,
    tag: page ? 'main' : 'div',
    props: {
      class: 'tasks',
      lang: 'en',
      'data-restorable': persistent && !page,
      'data-update-mode': page || !persistent ? 'live' : 'static',
    },
    children,
  };
}

// The overview aggregates per-card counters. Page clicks only affect the overview,
// so an inactive card never needs an implicit wake to catch up with page changes.
function restore(data: unknown) {
  const counts = new Map<string, number[]>();
  if (data == null) return counts;
  if (!Array.isArray(data)) throw new Error('Invalid dashboard counters');
  for (const entry of data) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== 'string' ||
      counts.has(entry[0]) ||
      !Array.isArray(entry[1]) ||
      entry[1].length !== tasks.length ||
      !entry[1].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      throw new Error('Invalid dashboard counters');
    counts.set(entry[0], entry[1]);
  }
  return counts;
}

export default function installPanel(
  api: PluginRuntimeApi,
  context: Readonly<PluginRuntimeContext>,
  signal: AbortSignal
) {
  const sessions = new Map<string, Surface>();
  const persistent =
    context.permissions.includes('storage.self') && context.permissions.includes('workspace.read');
  let counts = new Map<string, number[]>();
  let loaded = !persistent;
  let storageKey = '';
  let closed = false;
  let writes = Promise.resolve();
  const current = (s: Surface) => !closed && !signal.aborted && sessions.get(s.id) === s;

  async function load() {
    if (loaded || !persistent) return;
    const { workspaceKey } = await api.workspace.getCurrent();
    signal.throwIfAborted();
    if (!workspaceKey) throw new Error('Missing workspace');
    storageKey = 'dashboard.v1:' + workspaceKey;
    const saved = await api.storage.get(storageKey);
    signal.throwIfAborted();
    counts = restore(saved);
    loaded = true;
  }
  function values(s: Surface) {
    if (s.instance !== undefined) return counts.get(s.instance) ?? zero();
    const totals = zero();
    for (const row of counts.values())
      row.forEach((value, i) => {
        totals[i] += value;
      });
    return totals;
  }
  function fail(s: Surface) {
    if (!current(s)) return;
    sessions.delete(s.id);
    void api.remoteUI
      .send({ type: 'error', sessionId: s.id, message: 'Dashboard unavailable' })
      .catch(() => {});
  }
  function paint(s: Surface) {
    if (!current(s) || !s.visible || !loaded || (!s.resync && s.ack !== s.revision)) return;
    const next = values(s);
    const operations: RemoteOperation[] = [];
    next.forEach((value, i) => {
      if (value !== s.sent[i])
        operations.push({ op: 'setText', nodeId: buttonId(i) + 3, value: counter(value) });
    });
    if (!s.resync && !operations.length) return;
    operations.push({ op: 'setText', nodeId: 3, value: completed(next) });
    const baseRevision = s.revision;
    const revision = ++s.revision;
    const full = s.resync;
    s.resync = false;
    s.sent = next;
    const sessionId = s.id;
    void api.remoteUI
      .send(
        full
          ? { type: 'snapshot', sessionId, revision, root: view(s, next, persistent), css }
          : { type: 'patch', sessionId, revision, baseRevision, operations }
      )
      .catch(() => fail(s));
  }

  // Serialize read/modify/write, but allow ACK, visibility and dispose through immediately.
  function enqueue(s: Surface, operation: () => void | Promise<void>) {
    writes = writes
      .then(async () => {
        if (!current(s)) return;
        await load();
        if (current(s)) await operation();
      })
      .catch(() => fail(s));
  }
  const off = api.remoteUI.onMessage((message) => {
    const { sessionId, type } = message;
    if (closed || signal.aborted) return;
    if (type === 'mount') {
      if (
        message.pluginId !== context.pluginId ||
        message.version !== 1 ||
        sessions.has(sessionId) ||
        !['panel', 'page:main'].includes(message.widgetId)
      )
        return;
      const s: Surface = {
        id: sessionId,
        instance: message.widgetId === 'panel' ? message.instanceId : undefined,
        visible: message.visible,
        interactive: message.interactive,
        revision: 0,
        ack: 0,
        sequence: 0,
        sent: [],
        resync: true,
      };
      sessions.set(sessionId, s);
      enqueue(s, () => paint(s));
      return;
    }
    const s = sessions.get(sessionId);
    if (!s) return;
    switch (type) {
      case 'dispose':
        sessions.delete(sessionId);
        return;
      case 'resync':
        s.resync = true;
        break;
      case 'ack':
        if (message.revision !== s.revision) return;
        s.ack = message.revision;
        break;
      case 'visibility':
        if (!message.visible) s.resync = true;
        s.visible = message.visible;
        s.interactive = message.interactive;
        break;
      case 'event': {
        const i = message.bindingId - 1;
        if (
          !s.visible ||
          !s.interactive ||
          !s.ack ||
          message.name !== 'click' ||
          message.sequence <= s.sequence ||
          !tasks[i] ||
          message.nodeId !== buttonId(i)
        )
          return;
        s.sequence = message.sequence;
        enqueue(s, async () => {
          const key = s.instance ?? '';
          const row = (counts.get(key) ?? zero()).slice();
          if (row[i] === Number.MAX_SAFE_INTEGER) throw new Error('Counter limit reached');
          row[i]++;
          const next = new Map(counts).set(key, row);
          if (persistent) await api.storage.set(storageKey, [...next]);
          if (closed || signal.aborted) return;
          counts = next;
          for (const target of sessions.values())
            if (target.instance === undefined || target.instance === s.instance) paint(target);
        });
        return;
      }
      default:
        return;
    }
    paint(s);
  });
  return () => {
    closed = true;
    off();
    sessions.clear();
    counts.clear();
  };
}
