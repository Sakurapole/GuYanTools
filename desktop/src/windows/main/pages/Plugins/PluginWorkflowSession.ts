import {
  type Ref,
  computed,
  ref,
  shallowRef,
  onActivated,
  onDeactivated,
  onBeforeUnmount,
  onMounted,
  watch,
} from 'vue';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type {
  WorkflowDefinition,
  WorkflowRun,
  WorkflowData,
  PluginWorkflowApi,
} from '@/contracts/plugin_workflow';
import { newWorkflow, snapshot, startId } from './PluginWorkflowGraph';
import { useHomeProfileStore } from '../../stores/home_profile_store';

export function useWorkflowSession() {
  const profile = useHomeProfileStore();
  const host = window.pluginHostApi;
  const api = host?.workflows;
  const saved = shallowRef<WorkflowDefinition[]>([]);
  const plugins = shallowRef<InstalledPluginRecord[]>([]);
  const draft = ref<unknown>(newWorkflow()) as Ref<WorkflowDefinition>;
  const selected = ref(startId);
  const panel = ref<'inspect' | 'manual' | 'trial' | 'history'>('inspect');
  const records = shallowRef<WorkflowRun[]>([]);
  const current = shallowRef<WorkflowRun>();
  const error = ref('');
  const message = ref('');
  const busy = ref(false);
  const baseline = ref(JSON.stringify(draft.value));
  const dirty = computed(() => baseline.value !== JSON.stringify(draft.value));
  const existing = computed(() => saved.value.some((d) => d.id === draft.value.id));
  const canRun = computed(() => existing.value && !dirty.value && draft.value.enabled);
  let generation = 0,
    read = 0,
    catalog = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let unsubscribe: (() => void) | undefined;
  function stopPolling() {
    ++read;
    clearTimeout(timer);
  }
  function reset(def: WorkflowDefinition, imported = false) {
    stopPolling();
    draft.value = snapshot(def);
    baseline.value = imported ? '' : JSON.stringify(def);
    selected.value = startId;
    panel.value = 'inspect';
    records.value = [];
    current.value = undefined;
    error.value = '';
    message.value = '';
  }
  async function refreshCatalog() {
    const request = ++catalog;
    try {
      const result = await host?.listPlugins();
      if (request === catalog) plugins.value = result ?? [];
    } catch {
      if (request === catalog) plugins.value = [];
    }
  }
  async function task(action: (host: PluginWorkflowApi, live: () => boolean) => Promise<void>) {
    if (busy.value) return;
    if (!api?.listDefinitions) {
      error.value = '工作流服务尚未连接，请刷新重试';
      return;
    }
    busy.value = true;
    error.value = '';
    message.value = '';
    const request = generation;
    const live = () => request === generation;
    try {
      await action(api, live);
    } catch (e) {
      if (live())
        error.value =
          e instanceof Error && /^[A-Z_]{2,80}$/.test(e.message)
            ? '操作失败 · ' + e.message
            : '操作失败，请检查工作区、插件授权和输入';
    } finally {
      if (live()) busy.value = false;
    }
  }
  function load() {
    return task(async (host, live) => {
      const list = await host.listDefinitions();
      if (!live()) return;
      saved.value = list;
      reset(list.find((d) => d.id === draft.value.id) ?? list[0] ?? newWorkflow());
    });
  }
  async function valid(
    host: PluginWorkflowApi,
    definition: WorkflowDefinition,
    live: () => boolean
  ) {
    const report = await host.validate(definition);
    if (!live()) return false;
    if (!report.valid) {
      error.value = '校验失败 · ' + report.errors.join('、');
      return false;
    }
    return true;
  }
  function save(checkOnly = false) {
    const definition = snapshot(draft.value);
    return task(async (host, live) => {
      if (!(await valid(host, definition, live))) return;
      if (checkOnly) {
        message.value = '校验通过 · ' + definition.nodes.length + ' 个节点';
        return;
      }
      const result = await host.saveDefinition(definition);
      if (!live()) return;
      saved.value = [result, ...saved.value.filter((d) => d.id !== result.id)];
      if (JSON.stringify(definition) === JSON.stringify(draft.value))
        draft.value = snapshot(result);
      baseline.value = JSON.stringify(result);
      message.value = '工作流已保存';
    });
  }
  function remove() {
    const id = draft.value.id;
    return task(async (host, live) => {
      if (!(await host.deleteDefinition(id))) throw new Error('DELETE_FAILED');
      if (!live()) return;
      saved.value = saved.value.filter((d) => d.id !== id);
      reset(saved.value[0] ?? newWorkflow());
    });
  }
  function importDraft(text: string) {
    return task(async (host, live) => {
      let definition: WorkflowDefinition;
      try {
        if (new TextEncoder().encode(text).length > 131072) throw new Error();
        definition = JSON.parse(text);
        if (!definition || definition.version !== 1 || !Array.isArray(definition.nodes))
          throw new Error();
      } catch {
        error.value = '请选择有效的 v1 工作流 JSON（最大 128 KB）';
        return;
      }
      if (!(await valid(host, definition, live))) return;
      reset({ ...definition, id: newWorkflow().id, enabled: false }, true);
      message.value = '已导入为停用的副本，保存后生效';
    });
  }
  async function history(id?: string) {
    if (!active || !api?.listRuns) return;
    stopPolling();
    const request = read;
    const owner = draft.value.id;
    try {
      const runs = await api.listRuns(owner);
      if (read !== request) return;
      records.value = runs
        .filter((r) => r.workflowId === owner)
        .sort((a, b) => b.startedAt - a.startedAt);
      const target = id ?? records.value[0]?.id;
      const detail = target ? await api.getRun(target) : undefined;
      if (read !== request) return;
      current.value = detail?.workflowId === owner ? detail : undefined;
      if (current.value?.status === 'running' || records.value.some((r) => r.status === 'running'))
        timer = setTimeout(() => void history(target), 650);
    } catch {
      if (read === request) error.value = '无法读取运行记录，请刷新重试';
    }
  }
  function show(mode: typeof panel.value) {
    if (busy.value) return;
    if (mode === 'manual' && !canRun.value) {
      error.value = '请先启用并保存当前工作流';
      return;
    }
    panel.value = mode;
    error.value = '';
    message.value = '';
    if (mode === 'history') void history();
    else stopPolling();
  }
  function start(inputs: WorkflowData) {
    const mode = panel.value;
    if (mode !== 'trial' && mode !== 'manual') return;
    if (mode === 'manual' && !canRun.value) {
      error.value = '请先启用并保存当前工作流';
      return;
    }
    const definition = snapshot(draft.value);
    return task(async (host, live) => {
      if (!(await valid(host, definition, live))) return;
      const id =
        mode === 'trial'
          ? await host.trial(definition, snapshot(inputs))
          : await host.run(definition.id, snapshot(inputs));
      if (!live()) return;
      panel.value = 'history';
      await history(id);
    });
  }
  function cancel(id: string) {
    return task(async (host, live) => {
      const cancelled = await host.cancel(id);
      if (!live()) return;
      message.value = cancelled ? '已请求取消' : '此任务已结束';
      await history(id);
    });
  }
  function attach() {
    if (active) return;
    active = true;
    unsubscribe = host?.onContributionsChanged?.(() => void refreshCatalog());
    void refreshCatalog();
    if (panel.value === 'history') void history(current.value?.id);
  }
  function detach() {
    active = false;
    stopPolling();
    ++catalog;
    unsubscribe?.();
    unsubscribe = undefined;
  }
  watch(
    () => profile.activeProfileKey,
    () => {
      ++generation;
      busy.value = false;
      void refreshCatalog();
      saved.value = [];
      plugins.value = [];
      reset(newWorkflow());
      void load();
    }
  );
  onMounted(() => {
    attach();
    void load();
  });
  onActivated(attach);
  onDeactivated(detach);
  onBeforeUnmount(() => {
    ++generation;
    detach();
  });
  return {
    saved,
    plugins,
    draft,
    selected,
    panel,
    records,
    current,
    error,
    message,
    busy,
    dirty,
    existing,
    canRun,
    reset,
    load,
    save,
    remove,
    importDraft,
    history,
    show,
    start,
    cancel,
  };
}
