<script setup lang="ts">
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import type {
  PluginRuntimeMetrics,
  PluginRuntimeStatus,
  RuntimeBlocker,
  RuntimeInfrastructureMetrics,
} from '@/contracts/plugin_runtime_metrics';
import UiButton from '../../components/ui/UiButton.vue';

const props = withDefaults(defineProps<{ pluginId: string; visible?: boolean }>(), {
  visible: true,
});
const labels: Record<PluginRuntimeStatus, string> = {
  registered: '已注册',
  queued: '排队中',
  restricted: '受限',
  running: '运行中',
  idle: '待激活',
  activating: '激活中',
  suspended: '已休眠',
  suspending: '休眠中',
  disabled: '已停用',
  error: '运行异常',
};
const blockerLabels: Record<RuntimeBlocker, string> = {
  page: '活动页面',
  widget: '实时卡片',
  visible: '可见任务',
  interaction: '交互处理中',
  command: '命令执行中',
  capability: '能力调用中',
  background: '后台任务',
  job: '任务执行中',
  resident: '已授权常驻',
  media: '媒体播放或缓冲',
  other: '其他宿主任务',
};
const wakeLabels = {
  manual: '手动唤醒',
  onStartup: '启动应用',
  onPage: '打开页面',
  onWidgetVisible: '显示卡片',
  onCommand: '执行命令',
  onEvent: '宿主事件',
};
const healthLabels = {
  healthy: '正常',
  idle: '空闲',
  sleeping: '休眠',
  blocked: '阻塞',
  overload: '过载',
};
const phases = { starting: '启动中', ready: '就绪', closing: '关闭中' };
const failureLabels = {
  'worker-exit': '执行上下文退出',
  timeout: '响应超时',
  overload: '过载',
  'slot-exit': '宿主退出',
  unresponsive: '宿主无响应',
  migration: '迁移',
  invalidated: '授权或版本失效',
};
const api = window.pluginHostApi;
const { show: confirm } = useConfirmDialog();
const infrastructure = shallowRef<RuntimeInfrastructureMetrics>();
const pool = computed(() => infrastructure.value?.pool);
const metrics = shallowRef<PluginRuntimeMetrics>();
const canStopPlayback = computed(
  () => metrics.value?.activePlayback === true && !!api?.stopPluginPlayback
);
const activation = computed(() => metrics.value?.activation);
const recovery = computed(() => metrics.value?.pool?.recovery);
const active = ref(true);
const loading = ref(false);
const pending = ref(new Set<string>());
const changing = computed(() => pending.value.has(props.pluginId));
const loadError = ref('');
const actionError = ref('');
const foreground = ref(!document.hidden);
let generation = 0;
let timer: number | undefined;

function formatCPU(value?: number) {
  return value === undefined ? '—' : value.toFixed(1) + '%';
}
function formatTime(value?: number) {
  if (value === undefined) return '—';
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}
function formatMemory(kib?: number) {
  if (kib === undefined) return '—';
  return kib < 1024 ? kib + ' KiB' : (kib / 1024).toFixed(1) + ' MiB';
}
async function refresh() {
  if (
    !active.value ||
    !props.visible ||
    !foreground.value ||
    !props.pluginId ||
    loading.value ||
    changing.value
  )
    return;
  window.clearTimeout(timer);
  const request = generation;
  const id = props.pluginId;
  if (!api?.listPluginRuntimeMetrics) {
    loadError.value = '当前宿主不支持运行时监控';
    return;
  }
  loading.value = true;
  try {
    const rows = await api.listPluginRuntimeMetrics();
    if (request !== generation) return;
    metrics.value = rows.find((row) => row.pluginId === id);
    infrastructure.value = rows[0]?.infrastructure;
    loadError.value = '';
  } catch {
    if (request !== generation) return;
    metrics.value = undefined;
    infrastructure.value = undefined;
    loadError.value = '无法读取运行时数据，请重试';
  } finally {
    if (request === generation) {
      loading.value = false;
      timer = window.setTimeout(refresh, 3000);
    }
  }
}
async function act(action: 'toggle' | 'stop' | 'retry' | 'disable') {
  const row = metrics.value;
  if (!api || !row || changing.value || row.pluginId !== props.pluginId) return;
  if (loading.value) {
    if (action !== 'stop' || !canStopPlayback.value) return;
    // A slow background sample must not delay stopping or overwrite the post-stop reading.
    generation++;
    loading.value = false;
  }
  const suspend = row.status === 'running';
  const request = generation;
  window.clearTimeout(timer);
  pending.value.add(row.pluginId);
  actionError.value = '';
  try {
    if (action === 'toggle' && row.canToggleSuspension) {
      await api.setPluginSuspended(row.pluginId, suspend);
    } else if (action === 'stop' && row.activePlayback === true && api.stopPluginPlayback) {
      await api.stopPluginPlayback(row.pluginId);
    } else if (action === 'retry' && row.pool?.recovery?.quarantined) {
      await api.retryPluginRuntime?.(row.pluginId);
    } else if (action === 'disable' && row.status !== 'disabled') {
      const accepted = await confirm({
        title: '停用插件？',
        message: '请先保存未完成的内容。停用将结束此插件的任务和播放。',
        confirmText: '停用',
        danger: true,
      });
      if (accepted && request === generation) await api.disablePlugin(row.pluginId);
    }
  } catch {
    if (request === generation)
      actionError.value =
        action === 'toggle' && suspend
          ? '休眠失败，请检查活动页面和任务'
          : action === 'stop'
            ? '停止播放失败，请重试'
            : '操作失败，请检查插件状态后重试';
  } finally {
    pending.value.delete(row.pluginId);
    if (props.pluginId === row.pluginId) await refresh();
  }
}
function visibilityChanged() {
  foreground.value = !document.hidden;
}
onActivated(() => {
  active.value = true;
});
onDeactivated(() => {
  active.value = false;
});
onMounted(() => document.addEventListener('visibilitychange', visibilityChanged));
onUnmounted(() => {
  active.value = false;
  document.removeEventListener('visibilitychange', visibilityChanged);
});
watch(
  () => [props.pluginId, props.visible, foreground.value, active.value],
  (_, __, cleanup) => {
    cleanup(() => {
      generation++;
      window.clearTimeout(timer);
    });
    metrics.value = undefined;
    infrastructure.value = undefined;
    loading.value = false;
    loadError.value = actionError.value = '';
    void refresh();
  },
  { immediate: true }
);
</script>

<template>
  <section v-if="visible" class="runtime-metrics" aria-label="运行时资源">
    <header>
      <h3>运行时资源</h3>
      <span v-if="metrics" class="state" :data-status="metrics.status">{{
        metrics.status === 'running' && activation?.idle ? '空闲' : labels[metrics.status]
      }}</span>
      <div class="actions">
        <UiButton size="sm" variant="ghost" :disabled="loading || changing" @click="refresh"
          >刷新</UiButton
        >
        <UiButton
          v-if="
            metrics &&
            !metrics.nativeState &&
            (metrics.status === 'running' ||
              metrics.status === 'suspended' ||
              metrics.status === 'registered' ||
              (metrics.status === 'error' && activation && metrics.canToggleSuspension))
          "
          size="sm"
          :disabled="
            !api?.setPluginSuspended || !metrics.canToggleSuspension || changing || loading
          "
          @click="act('toggle')"
        >
          {{
            changing
              ? '处理中…'
              : metrics.status === 'running'
                ? '休眠'
                : metrics.status === 'error'
                  ? '重试'
                  : metrics.status === 'registered'
                    ? '唤醒'
                    : '恢复'
          }}
        </UiButton>
        <UiButton v-if="canStopPlayback" size="sm" :disabled="changing" @click="act('stop')"
          >停止播放</UiButton
        >
        <UiButton
          v-if="
            api?.retryPluginRuntime &&
            recovery?.quarantined &&
            metrics?.status === 'restricted' &&
            !metrics.pool?.blocked
          "
          size="sm"
          :disabled="loading || changing"
          @click="act('retry')"
          >手动重试</UiButton
        >
        <UiButton
          v-if="api?.disablePlugin && metrics && metrics.status !== 'disabled'"
          size="sm"
          variant="ghost"
          :disabled="loading || changing"
          @click="act('disable')"
          >停用</UiButton
        >
      </div>
    </header>
    <p v-if="loadError" role="alert">{{ loadError }}</p>
    <p v-else-if="!metrics" role="status">
      {{ loading ? '正在读取运行时数据…' : '暂无运行时记录' }}
    </p>
    <template v-else>
      <dl>
        <div>
          <dt>CPU</dt>
          <dd>
            {{ formatCPU(metrics.cpuPercent) }}
          </dd>
        </div>
        <div>
          <dt>工作集内存</dt>
          <dd>{{ formatMemory(metrics.workingSetKiB) }}</dd>
        </div>
        <div v-if="metrics.privateKiB !== undefined || infrastructure">
          <dt>私有内存</dt>
          <dd>{{ formatMemory(metrics.privateKiB) }}</dd>
        </div>
        <div>
          <dt>运行时 / 进程</dt>
          <dd>{{ metrics.runtimeCount }} / {{ metrics.processCount }}</dd>
        </div>
      </dl>
      <p v-if="metrics.sharedProcessCount">
        已排除 {{ metrics.sharedProcessCount }} 个共享进程的 CPU 和内存用量
      </p>
      <p v-if="metrics.partial">部分进程数据不可用，仅显示已采集的用量</p>
      <p>
        最近激活 {{ formatTime(metrics.lastActivatedAt) }}
        <template v-if="activation?.lastWake"> · {{ wakeLabels[activation.lastWake] }}</template>
        <template v-if="activation?.activationCount !== undefined">
          · 共 {{ activation.activationCount }} 次</template
        >
      </p>
      <p v-if="activation?.idleDeadline !== undefined">
        下次空闲检查 {{ formatTime(activation.idleDeadline) }}
      </p>
      <p v-if="canStopPlayback">
        正在播放或缓冲。关闭页面不会中断播放，点击“停止播放”可立即结束此插件的播放。
      </p>
      <div v-if="activation && (activation.blockers.length || activation.leases)" class="notice">
        <strong>暂不能休眠</strong>
        <p>
          {{
            activation.blockers.map((reason) => blockerLabels[reason]).join('、') || '仍有活动租约'
          }}
        </p>
        <p v-if="activation.blockers.includes('page')">请先保存内容并关闭活动页面。</p>
        <details v-if="activation.leaseDetails.length">
          <summary>活动租约 · {{ activation.leases }}</summary>
          <ul aria-label="活动租约">
            <li v-for="(lease, index) in activation.leaseDetails" :key="index">
              <strong>{{ blockerLabels[lease.reason] }}</strong>
              <span>开始 {{ formatTime(lease.createdAt) }}</span>
              <span>{{
                lease.deadline === undefined
                  ? '任务结束时释放'
                  : '到期 ' + formatTime(lease.deadline)
              }}</span>
            </li>
          </ul>
        </details>
      </div>
      <template v-if="metrics.pool">
        <p v-for="ctx in metrics.pool.contexts" :key="ctx.generation">
          {{ ctx.slotId }} · 代次 {{ ctx.generation }} · {{ healthLabels[ctx.health] }} · 引用
          {{ ctx.refs }}
        </p>
        <p v-for="(item, index) in metrics.pool.queue" :key="index">
          {{ item.priority === 'foreground' ? '前台' : '后台' }} ·
          {{ item.reason === 'startup' ? '等待宿主启动' : '等待可用槽位' }} · {{ item.waitMs }} ms
        </p>
        <p v-if="metrics.pool.blocked" class="error">上次清理未完成，宿主已阻止重新绑定。</p>
        <div v-if="recovery" class="notice">
          <strong>故障恢复 · {{ failureLabels[recovery.reason] }} × {{ recovery.failures }}</strong>
          <p v-if="recovery.quarantined">
            重复失败，已隔离并暂停自动恢复。请检查授权和插件版本后再手动重试。
          </p>
          <p v-else-if="recovery.nextAt !== undefined">
            计划重试 {{ formatTime(recovery.nextAt) }}
          </p>
          <p>恢复只重建执行上下文，不会重放之前的操作或自动播放。</p>
        </div>
      </template>
      <details v-if="infrastructure" class="infrastructure">
        <summary>共享进程 · {{ infrastructure.processes.length }} 个 PID</summary>
        <p>全局采样，每个物理 PID 只计一次，不分摊给插件。— 表示未知。</p>
        <p>
          合计 CPU {{ formatCPU(infrastructure.totals.cpuPercent) }} · 工作集
          {{ formatMemory(infrastructure.totals.workingSetKiB) }} · 私有内存
          {{ formatMemory(infrastructure.totals.privateKiB) }}
        </p>
        <p v-if="infrastructure.totals.partial">部分共享进程数据不可用，仅合计已采集的用量。</p>
        <ul aria-label="物理进程">
          <li v-for="proc in infrastructure.processes" :key="proc.pid">
            <strong>PID {{ proc.pid }}</strong>
            <span v-if="proc.pooled">执行池 · {{ proc.pluginCount }} 个插件</span>
            <span v-if="proc.playback">共享播放服务</span>
            <span>CPU {{ formatCPU(proc.cpuPercent) }}</span>
            <span>工作集 {{ formatMemory(proc.workingSetKiB) }}</span>
            <span>私有内存 {{ formatMemory(proc.privateKiB) }}</span>
          </li>
        </ul>
        <template v-if="pool">
          <h4>执行池 · {{ pool.active }} 个上下文 · 排队 {{ pool.waiting }}</h4>
          <ul aria-label="执行池槽位">
            <li v-for="slot in pool.slots" :key="slot.id">
              <strong>{{ slot.id }} · {{ phases[slot.phase] }}</strong>
              <span>PID {{ slot.pid ?? '—' }}</span>
              <span>隔离等级 {{ slot.isolation ?? '—' }}</span>
              <span>{{ slot.pluginCount }} 个插件</span>
              <span>上下文 {{ slot.active }} · 预留 {{ slot.reserved }}</span>
              <span v-if="slot.loadCpuPercent !== undefined || slot.loadPrivateMiB !== undefined"
                >调度采样 CPU {{ formatCPU(slot.loadCpuPercent) }} · 私有内存
                {{ slot.loadPrivateMiB === undefined ? '—' : slot.loadPrivateMiB + ' MiB' }}</span
              >
              <span>排队延迟 {{ slot.queueMs === undefined ? '—' : slot.queueMs + ' ms' }}</span>
              <span>更新/秒 {{ slot.updatesPerSecond ?? '—' }}</span>
              <span v-if="slot.idleAt !== undefined">计划回收 {{ formatTime(slot.idleAt) }}</span>
            </li>
          </ul>
          <p>
            拒绝 {{ pool.rejected }} · 排队超时 {{ pool.expired }} · 迁移 {{ pool.migrations }} ·
            迁移失败 {{ pool.migrationFailures }}
          </p>
          <h4>
            全局恢复 · 待处理 {{ pool.recovery.pending }} · 进行中 {{ pool.recovery.running }}
          </h4>
          <p>上下文故障 {{ pool.workerFailures }} · 槽位故障 {{ pool.slotFailures }}</p>
          <p>
            重试 {{ pool.recovery.retries }} · 已恢复 {{ pool.recovery.recovered }} · 拒绝
            {{ pool.recovery.denied }} · 失败 {{ pool.recovery.failed }} · 累计隔离
            {{ pool.recovery.quarantined }}
          </p>
          <p v-for="(fault, index) in pool.recovery.hostFailures" :key="index">
            {{ fault.reason === 'slot-exit' ? '宿主退出' : '宿主无响应' }} × {{ fault.failures }} ·
            {{
              fault.autoRecoveryStopped ? '已暂停自动恢复' : '退避至 ' + formatTime(fault.nextAt)
            }}
          </p>
        </template>
      </details>
      <details v-if="metrics.remoteSessions?.length" class="remote-sessions">
        <summary>Remote UI 会话 · {{ metrics.remoteSessionCount }}</summary>
        <ul aria-label="Remote UI 实例">
          <li v-for="session in metrics.remoteSessions" :key="session.instanceId">
            <strong>实例 {{ session.instanceId }}</strong>
            <span>{{ session.visible ? '可见' : '隐藏' }}</span>
            <span
              >首帧
              {{
                session.firstFrameMs === undefined ? '待确认' : session.firstFrameMs + ' ms'
              }}</span
            >
            <span>节点 {{ session.nodeCount }}</span>
            <span>累计 {{ session.bytes }} B</span>
            <span>快照 {{ session.snapshots }}</span>
            <span>补丁 {{ session.patches }}</span>
            <span>重同步 {{ session.resyncs }}</span>
            <span>丢弃 {{ session.discarded }}</span>
          </li>
        </ul>
        <p v-if="metrics.remoteSessions.length < metrics.remoteSessionCount">
          仅显示前 {{ metrics.remoteSessions.length }} 个实例
        </p>
      </details>
      <p v-else-if="metrics.remoteSessionCount">
        Remote UI 会话 · {{ metrics.remoteSessionCount }}
      </p>
      <p v-if="metrics.lastError" class="error">最近错误 · {{ metrics.lastError }}</p>
    </template>
    <p v-if="actionError" role="alert">{{ actionError }}</p>
  </section>
</template>

<style scoped lang="scss">
.runtime-metrics {
  min-width: 0;
  padding: 13px 14px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel-muted);
  overflow-wrap: anywhere;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
  header,
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  h3 {
    font-size: var(--ui-font-size-sm);
    font-weight: 700;
    margin: 0;
  }
  .actions {
    margin-left: auto;
  }
  .state,
  p,
  dt {
    color: var(--ui-text-muted);
  }
  .state[data-status='running'] {
    color: var(--ui-state-success);
    font-weight: 600;
  }
  .error,
  [role='alert'],
  .state[data-status='error'] {
    color: var(--ui-state-error);
  }
  dl {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 8px;
    margin: 12px 0;
  }
  dl > div {
    padding: 8px 10px;
    border: 1px solid var(--ui-border-subtle);
    border-radius: var(--ui-radius-xs);
    background: var(--ui-surface-panel);
  }
  dd {
    margin: 4px 0 0;
    color: var(--ui-text-primary);
    font-size: var(--ui-font-size-md);
    font-weight: 700;
  }
  .notice,
  .infrastructure {
    border-inline-start: 2px solid
      color-mix(in srgb, var(--primary-color) 45%, var(--ui-border-subtle));
    padding-inline-start: 10px;
    margin-block: 10px;
  }
  h4 {
    margin: 10px 0 4px;
    color: var(--ui-text-primary);
  }
  details {
    margin-bottom: 8px;
    summary {
      cursor: pointer;
      padding: 4px 0;
      color: var(--ui-text-secondary);
      font-weight: 600;
      &:focus-visible {
        outline: 2px solid var(--ui-input-focus-border);
        outline-offset: 2px;
      }
    }
    ul {
      max-height: 15rem;
      overflow: auto;
      scrollbar-width: thin;
      margin: 0;
      padding: 0;
    }
    li {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 12px;
      margin-top: 8px;
      overflow-wrap: anywhere;
    }
  }
  p {
    margin: 4px 0 0;
    overflow-wrap: anywhere;
  }
}
</style>
