import type {
  PluginRuntimeApi,
  PluginRuntimeContext,
  PluginSystemResourceUsage,
} from '@guyantools/plugin-sdk';
import { css, diff, display, historyLimit, tree } from './view';

interface Panel {
  visible: boolean;
  revision: number;
  waiting: boolean;
  pending: boolean;
  last?: ReturnType<typeof display>;
}

// Multiple views of this worker share one timer and at most one outstanding read.
export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  const panels = new Map<string, Panel>();
  const history: PluginSystemResourceUsage[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reading = false;
  let generation = 0;
  let failure = context.permissions.includes('system.metrics.read')
    ? ''
    : '请在插件权限中允许读取系统资源用量';
  const visible = () => !signal.aborted && [...panels.values()].some((p) => p.visible);

  function paint(sessionId: string, panel: Panel) {
    if (!panel.visible || signal.aborted) return;
    if (panel.waiting) {
      panel.pending = true;
      return;
    }
    panel.pending = false;
    const next = display(history, failure);
    const operations = panel.last ? diff(panel.last, next) : undefined;
    if (operations?.length === 0) return;
    const baseRevision = panel.revision;
    const revision = ++panel.revision;
    panel.last = next;
    panel.waiting = true;
    void api.remoteUI
      .send(
        operations
          ? { type: 'patch', sessionId, baseRevision, revision, operations }
          : { type: 'snapshot', sessionId, revision, root: tree(next), css }
      )
      .catch(() => {
        if (panels.get(sessionId) === panel && panel.revision === revision) {
          panels.delete(sessionId);
          schedule();
        }
      });
  }

  function schedule() {
    if (!visible()) {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      generation++;
      history.length = 0;
    } else if (!reading && timer === undefined && !failure) {
      void sample();
    }
  }

  async function sample() {
    timer = undefined;
    if (!visible()) return;
    const turn = generation;
    reading = true;
    try {
      const usage = await api.system.getResourceUsage();
      if (turn === generation && usage.sampledAt !== history[history.length - 1]?.sampledAt) {
        history.push(usage);
        if (history.length > historyLimit) history.shift();
      }
    } catch {
      if (turn === generation) {
        history.length = 0;
        failure = '读取已停止，请检查插件授权并重新启用';
      }
    } finally {
      reading = false;
    }
    if (signal.aborted) return;
    if (turn !== generation) return schedule();
    for (const [id, panel] of panels) paint(id, panel);
    if (visible() && !failure) timer = setTimeout(sample, 1200);
  }

  const unsubscribe = api.remoteUI.onMessage((message) => {
    const id = message.sessionId;
    if (message.type === 'mount' && message.widgetId === 'usage') {
      const panel = { visible: message.visible, revision: 0, waiting: false, pending: false };
      panels.set(id, panel);
      paint(id, panel);
      schedule();
      return;
    }
    const panel = panels.get(id);
    if (!panel) return;
    switch (message.type) {
      case 'dispose':
        panels.delete(id);
        schedule();
        break;
      case 'visibility':
        panel.visible = message.visible;
        if (panel.visible) paint(id, panel);
        schedule();
        break;
      case 'ack':
        if (message.revision !== panel.revision) return;
        panel.waiting = false;
        if (panel.pending) paint(id, panel);
        break;
      case 'resync':
        panel.waiting = false;
        panel.last = undefined;
        paint(id, panel);
        break;
    }
  });

  signal.addEventListener(
    'abort',
    () => {
      unsubscribe();
      panels.clear();
      schedule();
    },
    { once: true }
  );
  await api.lifecycle.ready();
}
