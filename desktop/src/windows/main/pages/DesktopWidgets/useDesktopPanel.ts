import {
  computed,
  inject,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  provide,
  reactive,
  ref,
  shallowRef,
  type InjectionKey,
} from 'vue';
import {
  BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID as id,
  isBuiltinDesktop,
  type DesktopAction,
  type DesktopKind,
  type DesktopSnapshot,
  type DesktopVersion,
} from '@/contracts/desktop_widgets';
import type { NativeRuntimeHandleSummary } from '@/contracts/native_runtime';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { useAppConfigStore } from '../../stores/app_config_store';
import { runtimeStartupEnabled } from '@/contracts/plugin_host';

export function revisionOf({ generation, revision }: DesktopVersion) {
  return { generation, revision };
}

export function panelError(error: unknown) {
  const message = String(error instanceof Error ? error.message : error);
  for (const [code, text] of Object.entries({
    DESKTOP_STALE: '桌面已发生变化。已重新读取配置，请核对后重试。',
    DESKTOP_NOT_READY: '正在载入桌面，请稍后重试。',
    DESKTOP_BUSY: '桌面正在处理其他操作，请完成后重试。',
    DESKTOP_READ_ONLY: '当前布局只读。请检查存储权限后重启桌面组件。',
    DESKTOP_INPUT_INVALID: '输入内容不符合要求，请检查后重试。',
    DESKTOP_PROVIDER_UNAVAILABLE: '插件尚未安装、启用或授权，请检查插件页。',
    DESKTOP_STOPPED: '桌面组件已停止。',
    DESKTOP_UNAVAILABLE: '当前环境不支持桌面组件。请在 Windows 正常模式下打开。',
    NATIVE_RUNTIME: '原生桌面窗口未响应，请稍后重新连接。',
    NATIVE_COMMAND_REJECTED: '当前桌面引擎未响应，请停止后重新启动。',
  }))
    if (message.includes(code)) return text;
  return message.replace(/^.*Error: /, '').slice(0, 200);
}

interface CardDraft {
  instanceId?: string;
  generation: number;
  kind: DesktopKind;
  title?: { original: string; value: string };
  note?: { original: string; value: string };
}

function panelController() {
  const snapshot = shallowRef<DesktopSnapshot>();
  // Retain unsaved fields across card/tab switches in this page only.
  const drafts = reactive(new Map<number, CardDraft>());
  const active = ref(false),
    saving = ref(false),
    running = ref(false),
    loading = ref(true),
    available = ref(false);
  const error = ref(''),
    selected = ref(0),
    tab = ref('cards');
  const current = computed(() =>
    snapshot.value?.cards.find((row) => row.card.id === selected.value)
  );
  const disabled = computed(() => saving.value || !snapshot.value?.ready || snapshot.value.busy);
  const readonly = computed(() => disabled.value || !!snapshot.value?.readOnly);
  const config = useAppConfigStore();
  const startup = computed(() => runtimeStartupEnabled(config.config.plugins.items[id]));
  const confirm = useConfirmDialog();
  let epoch = 0;
  let stopNative: (() => void) | undefined;
  let stopCatalog: (() => void) | undefined;
  let visible = false;
  let watchToken = 0;
  let requestIndex = 0;
  let reading = false;

  function accept(next: DesktopSnapshot, focusNew = false) {
    const before = snapshot.value;
    if (before && before.generation === next.generation && before.revision > next.revision) return;
    for (const [id, draft] of drafts) {
      const card = next.cards.find((row) => row.card.id === id)?.card;
      if (
        !card ||
        draft.generation !== next.generation ||
        draft.kind !== card.kind ||
        draft.instanceId !== card.plugin?.instanceId
      ) {
        drafts.delete(id);
        continue;
      }
      if (draft.note?.value === card.note) delete draft.note;
      if (draft.title?.value === card.title) delete draft.title;
      if (!draft.note && !draft.title) drafts.delete(id);
    }
    snapshot.value = next;
    running.value = true;
    if (focusNew || !next.cards.some((r) => r.card.id === selected.value)) {
      selected.value = next.selected || next.cards[0]?.card.id || 0;
    }
  }

  function stopWatching(cancel = true) {
    watchToken++;
    const prior = snapshot.value;
    if (cancel && prior && window.pluginHostApi?.desktopControl) {
      void window.pluginHostApi
        .desktopControl({ op: 'cancel', ...revisionOf(prior) })
        .catch(() => {});
    }
  }

  async function observe(token: number) {
    const api = window.pluginHostApi;
    while (active.value && token === watchToken && snapshot.value && api) {
      try {
        const previous = revisionOf(snapshot.value);
        const update = await api.desktopControl({ op: 'wait', ...previous });
        if (token !== watchToken || !active.value || !snapshot.value) return;
        if (update.stopped) {
          snapshot.value = undefined;
          running.value = false;
          return;
        }
        if (
          update.revision !== snapshot.value.revision ||
          update.generation !== snapshot.value.generation
        ) {
          const next = await api.desktopControl({ op: 'read' });
          if (token === watchToken && active.value) accept(next);
        }
      } catch (e) {
        if (token === watchToken && active.value) {
          error.value = panelError(e);
          if (String(e).includes('DESKTOP_STOPPED')) {
            running.value = false;
            snapshot.value = undefined;
          }
        }
        return;
      }
    }
  }

  async function read(start = false) {
    const api = window.pluginHostApi;
    if (!api || !active.value) return;
    const ref = ++requestIndex;
    reading = true;
    stopWatching();
    loading.value = !snapshot.value;
    error.value = '';
    try {
      const next = await api.desktopControl({ op: 'read', start });
      if (ref !== requestIndex || !active.value) return;
      accept(next);
      void observe(++watchToken);
    } catch (e) {
      if (ref !== requestIndex) return;
      if (!String(e).includes('DESKTOP_STOPPED')) error.value = panelError(e);
      snapshot.value = undefined;
      running.value = false;
    } finally {
      if (ref === requestIndex) {
        reading = false;
        loading.value = false;
      }
    }
  }

  function syncRuntime(list: NativeRuntimeHandleSummary[]) {
    if (!active.value) return;
    const handle = list.find((item) => item.pluginId === id);
    const live = !!handle && ['ready', 'hidden', 'visible'].includes(handle.state);
    if (!live) {
      if (handle && ['starting', 'handshaking'].includes(handle.state)) {
        loading.value = true;
        return;
      }
      requestIndex++;
      reading = false;
      drafts.clear();
      stopWatching(false);
      snapshot.value = undefined;
      loading.value = false;
      running.value = false;
    } else if (!snapshot.value || handle.generation !== snapshot.value.generation) {
      running.value = true;
      if (!saving.value && !reading) void read();
    }
  }
  async function connect() {
    if (active.value || !visible || document.visibilityState === 'hidden') return;
    active.value = true;
    const cycle = ++epoch;
    const api = window.pluginHostApi;
    if (!api?.desktopControl) {
      loading.value = false;
      return;
    }
    let catalogRequest = 0;
    const catalog = async () => {
      const request = ++catalogRequest;
      try {
        const plugins = await api.listPlugins();
        if (!active.value || cycle !== epoch || request !== catalogRequest) return;
        available.value = plugins.some(
          (p) => isBuiltinDesktop(p) && p.enabled && p.status === 'enabled'
        );
      } catch (e) {
        if (cycle === epoch && request === catalogRequest) {
          error.value = panelError(e);
          loading.value = false;
        }
      }
    };
    // Pin placement and unrelated plugin changes can update the catalog frequently.
    // The independent long-poll already covers changes to the desktop layout.
    let receivedRuntime = false;
    stopNative = api.onNativeRuntimesChanged((list) => {
      if (cycle !== epoch) return;
      receivedRuntime = true;
      syncRuntime(list);
    });
    stopCatalog = api.onContributionsChanged(catalog);
    try {
      const [handles] = await Promise.all([api.listNativeRuntimes(), catalog()]);
      if (cycle === epoch && !receivedRuntime) syncRuntime(handles);
    } catch (e) {
      if (cycle === epoch && !receivedRuntime) {
        error.value = panelError(e);
        loading.value = false;
      }
    }
  }
  function disconnect() {
    if (!active.value) return;
    active.value = false;
    epoch++;
    requestIndex++;
    reading = false;
    stopWatching();
    stopNative?.();
    stopCatalog?.();
    snapshot.value = undefined;
    saving.value = false;
  }

  async function apply(action: DesktopAction, expected?: DesktopVersion) {
    const current = snapshot.value;
    if (!current || !active.value || saving.value || !window.pluginHostApi) return false;
    if (
      expected &&
      (expected.generation !== current.generation || expected.revision !== current.revision)
    ) {
      error.value = panelError('DESKTOP_STALE');
      return false;
    }
    const cycle = epoch;
    saving.value = true;
    error.value = '';
    try {
      const next = await window.pluginHostApi.desktopControl({
        op: 'apply',
        ...revisionOf(current),
        action,
      });
      if (cycle !== epoch || !snapshot.value || snapshot.value.generation !== next.generation)
        return false;
      accept(next, action.key.startsWith('add-') || action.key === 'presets');
      return !next.warning;
    } catch (e) {
      if (cycle !== epoch) return false;
      if (String(e).includes('DESKTOP_STALE')) await read();
      error.value = panelError(e);
      return false;
    } finally {
      if (cycle === epoch) saving.value = false;
    }
  }
  async function ask(action: DesktopAction, title: string, message: string, confirmText: string) {
    if (!snapshot.value) return false;
    const version = revisionOf(snapshot.value);
    if (!(await confirm.show({ title, message, confirmText, danger: true }))) return false;
    return apply({ ...action, confirmed: true }, version);
  }
  async function setStartup(enabled: boolean) {
    const prefs: Record<string, unknown> = {
      ...config.config.plugins.items[id],
      runOnStartup: enabled,
    };
    delete prefs.openWindowOnStartup;
    try {
      await config.updateConfig({ plugins: { items: { [id]: prefs } } });
    } catch (e) {
      error.value = panelError(e);
    }
  }
  async function stop() {
    if (!window.pluginHostApi || saving.value) return;
    saving.value = true;
    try {
      stopWatching();
      await window.pluginHostApi.stopNativeRuntime(id);
      syncRuntime([]);
    } catch (e) {
      error.value = panelError(e);
    } finally {
      saving.value = false;
    }
  }

  function show() {
    visible = true;
    void connect();
  }
  function hide() {
    visible = false;
    disconnect();
  }
  function visibility() {
    if (document.visibilityState === 'hidden') disconnect();
    else void connect();
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', visibility);
    show();
  });
  onActivated(show);
  onDeactivated(hide);
  onBeforeUnmount(() => {
    hide();
    document.removeEventListener('visibilitychange', visibility);
  });
  return {
    snapshot,
    drafts,
    active,
    saving,
    running,
    loading,
    available,
    error,
    selected,
    tab,
    current,
    disabled,
    readonly,
    startup,
    read,
    apply,
    ask,
    setStartup,
    stop,
  };
}
const key: InjectionKey<ReturnType<typeof panelController>> = Symbol('desktop-panel');
export function provideDesktopPanel() {
  const panel = panelController();
  provide(key, panel);
  return panel;
}
export function useDesktopPanel() {
  const panel = inject(key);
  if (!panel) throw new Error('Desktop page provider required');
  return panel;
}
