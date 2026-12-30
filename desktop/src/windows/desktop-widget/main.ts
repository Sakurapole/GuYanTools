import '@guyantools/ui-core/tokens.css';
import '../main/assets/theme.scss';
import './window.css';
import type {
  DesktopWebApi,
  DesktopWebAppearance,
  DesktopWebContext,
} from '@/contracts/desktop_widgets';
import type { PluginWidgetView } from '@guyantools/plugin-sdk';

declare global {
  interface Window {
    desktopWidget: DesktopWebApi;
  }
}

const api = window.desktopWidget;
const root = document.getElementById('surface')!;
const notice = document.getElementById('notice')!;
const close = document.getElementById('remove')!;
const frame = new AbortController();
let disposed = false;
let disposeContent: (() => void) | undefined;
function applyAppearance({ theme, surfaceMode }: DesktopWebAppearance) {
  const html = document.documentElement;
  html.dataset.theme = theme;
  html.classList.toggle('dark', theme === 'dark');
  html.classList.toggle('light', theme === 'light');
  html.classList.toggle('surface-acrylic', surfaceMode === 'acrylic');
  html.classList.toggle('surface-normal', surfaceMode === 'normal');
}
function status(message = '') {
  notice.hidden = !message;
  notice.textContent = message;
}
function renderCard(view: PluginWidgetView | undefined, content: HTMLElement, description: string) {
  content.replaceChildren();
  const text = (tag: string, value: unknown) => {
    const node = document.createElement(tag);
    node.textContent = String(value);
    content.append(node);
  };
  if (view?.value !== undefined) text('strong', view.value);
  if (view?.message || description) text('p', view?.message ?? description);
  if (view?.progress !== undefined) {
    const bar = document.createElement('progress');
    bar.value = view.progress;
    bar.max = 100;
    content.append(bar);
  }
  for (const row of view?.rows ?? []) text('div', row.label + '  ' + row.value);
}

async function declarative({ widget }: DesktopWebContext) {
  const content = document.createElement('section');
  root.append(content);
  const action = document.createElement('button');
  let pending = false;
  let refresh: number | undefined;
  const schedule = () => {
    if (disposed || !widget.dataCommandId || refresh !== undefined) return;
    refresh = window.setTimeout(() => {
      refresh = undefined;
      if (action.disabled) pending = true;
      else if (!disposed) void load('load');
    }, 100);
  };
  const load = async (trigger: 'load' | 'action') => {
    action.disabled = true;
    try {
      const result = await api.command(trigger);
      if (!disposed) {
        renderCard(result, content, widget.description ?? '');
        status();
      }
    } catch {
      status('组件数据暂时不可用');
    } finally {
      action.disabled = false;
      if (pending) {
        pending = false;
        schedule();
      }
    }
  };
  renderCard(undefined, content, widget.description ?? '');
  if (widget.actionId || widget.dataCommandId) {
    action.textContent = widget.actionId ? (widget.actionLabel ?? '执行') : '刷新';
    action.addEventListener('click', () => void load(widget.actionId ? 'action' : 'load'), {
      signal: frame.signal,
    });
    root.append(action);
  }
  status();
  if (widget.dataCommandId) {
    const unsubscribe = api.onRefresh(schedule);
    disposeContent = () => {
      window.clearTimeout(refresh);
      unsubscribe();
    };
    await load('load');
  }
}

async function start() {
  // Subscribe first so an appearance change during the initial IPC round trip
  // is not overwritten by an older context reply.
  let updated = false;
  const unsubscribe = api.onTheme((appearance) => {
    updated = true;
    applyAppearance(appearance);
  });
  frame.signal.addEventListener('abort', unsubscribe, { once: true });
  const ctx = await api.context();
  if (disposed) return;
  if (!updated) applyAppearance(ctx);
  document.getElementById('name')!.textContent = ctx.widget.title;
  close.addEventListener(
    'click',
    () =>
      void api.remove().catch(() => {
        if (!disposed) status('移除失败，请从主应用重试');
      }),
    { signal: frame.signal }
  );
  if (ctx.widget.render === 'declarative') {
    await declarative(ctx);
    return;
  }
  const { remoteWidgetSession } = await import('../main/widgets/home/remote_widget_session');
  if (disposed) return;
  const dimensions = () => ({
    width: Math.max(1, root.clientWidth),
    height: Math.max(1, root.clientHeight),
    ...(ctx.widget.size ?? { colSpan: 4, rowSpan: 2 }),
  });
  const session = remoteWidgetSession(root.attachShadow({ mode: 'open' }), api, (state) =>
    status(state === 'ready' ? '' : '组件无响应，请从主应用重新添加')
  );
  const observer = new ResizeObserver(() => session.resize(dimensions()));
  const visible = () =>
    session.state(!document.hidden, !document.hidden && !ctx.widget.clickThrough);
  document.addEventListener('visibilitychange', visible, { signal: frame.signal });
  const stopRefresh = api.onRefresh(() => {
    if (!disposed && !document.hidden) session.resync();
  });
  disposeContent = () => {
    stopRefresh();
    observer.disconnect();
    session.dispose();
  };
  await session.mount({
    ...dimensions(),
    pluginId: ctx.pluginId,
    instanceId: ctx.instanceId,
    widgetId: ctx.widget.id,
  });
  if (!disposed) {
    observer.observe(root);
    visible();
  }
}
window.addEventListener(
  'pagehide',
  () => {
    disposed = true;
    frame.abort();
    disposeContent?.();
  },
  { once: true }
);
void start().catch(() => status('无法载入桌面组件'));
