<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { PluginRuntimeApi, RemoteContextMenuDetail } from '@guyantools/plugin-sdk';
import AddDownloadDialog from './AddDownloadDialog.vue';
import DownloadDetails from './DownloadDetails.vue';
import DownloadDialog from './DownloadDialog.vue';
import DownloadRow from './DownloadRow.vue';
import DownloadSettings from './DownloadSettings.vue';
import {
  bytes,
  canAct,
  categoryOf,
  categoryOptions,
  clockTime,
  errorText,
  running,
  type CheckedEvent,
  type Task,
  type TaskAction,
  type ValueEvent,
} from './download';
import { useDownloads } from './useDownloads';

const props = defineProps<{ api: PluginRuntimeApi }>();
const { queue, loading, busy, feedback, notice, notifySystem, refresh, run } = useDownloads(
  props.api
);
const settingsOpen = ref(false);
const addOpen = ref(false);
const removeIds = ref<string[]>([]);
const deleteFiles = ref(false);
const detailsId = ref('');
const rowMenu = ref<RemoteContextMenuDetail & { taskId: string }>();
const filter = ref('all');
const category = ref('all');
const search = ref('');
const selected = ref(new Set<string>());
const page = ref(1);
const pageSize = 14;
const filters = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '进行中' },
  { value: 'paused', label: '暂停 / 取消' },
  { value: 'done', label: '已完成' },
  { value: 'failed', label: '失败' },
];
const actions = [
  { value: 'start', label: '开始 / 继续' },
  { value: 'pause', label: '暂停' },
  { value: 'cancel', label: '取消任务' },
  { value: 'prioritize', label: '移到队首' },
  { value: 'remove', label: '移除记录' },
] as const;

const tasks = computed(() => queue.value?.tasks ?? []);
const details = computed(() => tasks.value.find((task) => task.id === detailsId.value));
const active = computed(() => tasks.value.filter((task) => running(task.status)));
const waiting = computed(() => tasks.value.filter((task) => task.status === 'Waiting').length);
const completed = computed(() => tasks.value.filter((task) => task.status === 'Done'));
const totalSpeed = computed(() => active.value.reduce((sum, task) => sum + task.speed, 0));
const selectedTasks = computed(() => tasks.value.filter((task) => selected.value.has(task.id)));
const removingProgress = computed(() =>
  tasks.value.some((task) => removeIds.value.includes(task.id) && task.status !== 'Done')
);
const availableActions = computed(() =>
  actions.filter(({ value }) => selectedTasks.value.some((task) => canAct(task, value)))
);
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  return tasks.value.filter((task) => {
    if (category.value !== 'all' && categoryOf(task.name) !== category.value) return false;
    if (
      query &&
      !task.name.toLowerCase().includes(query) &&
      !task.url.toLowerCase().includes(query)
    )
      return false;
    switch (filter.value) {
      case 'active':
        return task.status === 'Waiting' || running(task.status);
      case 'paused':
        return task.status === 'Paused' || task.status === 'Canceled';
      case 'done':
        return task.status === 'Done';
      case 'failed':
        return task.status === 'Failed';
      default:
        return true;
    }
  });
});
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)));
const visibleTasks = computed(() =>
  filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize)
);
const menuTask = computed(() =>
  visibleTasks.value.find((task) => task.id === rowMenu.value?.taskId)
);
const selectedOnPage = computed(
  () => visibleTasks.value.filter((task) => selected.value.has(task.id)).length
);
const scheduleLabel = computed(() => {
  const schedule = queue.value?.settings.schedule;
  if (!schedule?.enabled) return '';
  return '定时 ' + clockTime(schedule.start_minute) + '–' + clockTime(schedule.end_minute);
});

watch(
  [filter, category, search],
  () => {
    page.value = 1;
    selected.value = new Set();
    rowMenu.value = undefined;
  },
  { flush: 'sync' }
);
watch(pages, (count) => {
  page.value = Math.min(page.value, count);
});
watch(menuTask, (task) => {
  if (!task) rowMenu.value = undefined;
});
watch(queue, (state) => {
  if (state) return;
  settingsOpen.value = false;
  addOpen.value = false;
  removeIds.value = [];
  detailsId.value = '';
  rowMenu.value = undefined;
  selected.value = new Set();
});

function selectTasks(ids: string[], checked: boolean) {
  const next = new Set(selected.value);
  for (const id of ids) {
    if (checked) next.add(id);
    else next.delete(id);
  }
  selected.value = next;
}

function openAdd() {
  feedback.value = undefined;
  addOpen.value = true;
}

async function add(input: Record<string, unknown>) {
  const result = await run<{ added: number; skipped: number }>('task.add', input);
  if (!result) return;
  filter.value = 'all';
  category.value = 'all';
  search.value = '';
  addOpen.value = false;
  page.value = pages.value;
  void notifySystem(
    '已添加 ' +
      result.added +
      ' 个任务' +
      (result.skipped ? '，跳过 ' + result.skipped + ' 个重复链接。' : '。')
  );
}

async function saveSettings(value: Record<string, unknown>) {
  if (await run('settings.update', value)) {
    settingsOpen.value = false;
    notice('下载设置已保存。');
  }
}

async function refreshPage() {
  feedback.value = undefined;
  await refresh();
}

async function action(method: TaskAction, targets: Task[]) {
  const ids = targets.filter((task) => canAct(task, method)).map((task) => task.id);
  if (!ids.length) return;
  if (method === 'remove') {
    feedback.value = undefined;
    deleteFiles.value = false;
    removeIds.value = ids;
    return;
  }
  await run('task.' + method, { task_ids: ids });
}

async function remove() {
  const ids = [...removeIds.value];
  const requestedDeleteFiles = deleteFiles.value;
  const result = await run<{ changed: number; cleanup_failed: number; files_deleted: number }>(
    'task.remove',
    {
      task_ids: ids,
      delete_files: deleteFiles.value,
    }
  );
  if (!result) return;
  removeIds.value = [];
  deleteFiles.value = false;
  selectTasks(ids, false);
  if (result.cleanup_failed) {
    notice(
      '已移除 ' +
        result.changed +
        ' 条记录，其中 ' +
        result.cleanup_failed +
        ' 个任务的临时文件未能清理。',
      true
    );
  } else {
    notice(
      '已移除 ' +
        result.changed +
        ' 条记录' +
        (requestedDeleteFiles ? '，并删除了 ' + result.files_deleted + ' 个文件。' : '。')
    );
  }
}

async function copyLink() {
  const task = menuTask.value;
  rowMenu.value = undefined;
  if (!task) return;
  try {
    await props.api.system.writeClipboardText(task.url);
    notice('已复制下载链接。');
  } catch (error) {
    const message = errorText(error);
    notice(
      message.includes('PERMISSION_DENIED')
        ? '请在插件管理中批准「剪贴板」权限。'
        : '无法复制下载链接。' + message,
      true
    );
  }
}
</script>

<template>
  <main class="download-page" data-ui-components="guyantools">
    <header class="download-header">
      <h1>{{ settingsOpen ? '下载设置' : '并发下载器' }}</h1>
      <div class="download-inline">
        <gt-button v-if="settingsOpen" :disabled="busy" @gt-click="settingsOpen = false"
          >返回队列</gt-button
        >
        <template v-else>
          <gt-button :disabled="!queue || busy" @gt-click="settingsOpen = true">设置</gt-button>
          <gt-button variant="primary" :disabled="!queue || busy" @gt-click="openAdd"
            >新建下载</gt-button
          >
        </template>
      </div>
    </header>

    <div
      v-if="feedback && !addOpen && !removeIds.length"
      class="download-feedback"
      :role="feedback.error ? 'alert' : 'status'"
    >
      <span :class="{ 'download-error': feedback.error }">{{ feedback.text }}</span>
      <gt-button variant="ghost" size="sm" @gt-click="feedback = undefined">关闭</gt-button>
    </div>

    <DownloadSettings
      v-if="settingsOpen && queue"
      :api="api"
      :settings="queue.settings"
      :busy="busy"
      @save="saveSettings"
    />
    <section v-else class="download-board" aria-label="下载队列">
      <template v-if="queue">
        <div class="download-filters">
          <div class="download-filter-tabs">
            <gt-tabs
              :items="filters"
              :value="filter"
              variant="segmented"
              size="sm"
              aria-label="任务状态"
              @gt-change="(event: ValueEvent) => (filter = event.detail.value)"
            />
          </div>
          <div class="download-find">
            <gt-select
              :value="category"
              :options="categoryOptions"
              size="sm"
              aria-label="文件类型"
              @gt-change="(event: ValueEvent) => (category = event.detail.value)"
            />
            <gt-input
              :value="search"
              type="search"
              size="sm"
              aria-label="搜索下载任务"
              placeholder="搜索文件名或链接"
              @gt-input="(event: ValueEvent) => (search = event.detail.value)"
            />
          </div>
        </div>

        <div class="download-toolbar">
          <div class="download-inline">
            <gt-button
              size="sm"
              :disabled="busy"
              @gt-click="run('queue.hold', { held: !queue.held })"
            >
              {{ queue.held ? '恢复队列' : '暂停队列' }}
            </gt-button>
            <span v-if="queue.held" class="download-subtle">队列已暂停</span>
            <span v-else-if="!queue.schedule_open && waiting" class="download-subtle"
              >等待定时开始</span
            >
            <span v-else-if="scheduleLabel" class="download-subtle">{{ scheduleLabel }}</span>
          </div>
          <div v-if="selectedTasks.length" class="download-inline download-selection-actions">
            <span class="download-subtle">选中 {{ selectedTasks.length }} 项</span>
            <gt-button
              v-for="item in availableActions"
              :key="item.value"
              size="sm"
              variant="ghost"
              :disabled="busy"
              @gt-click="action(item.value, selectedTasks)"
            >
              {{ item.label }}
            </gt-button>
          </div>
          <gt-button
            v-else-if="completed.length"
            size="sm"
            variant="ghost"
            :disabled="busy"
            @gt-click="action('remove', completed)"
            >清理已完成</gt-button
          >
        </div>

        <div v-if="visibleTasks.length" class="download-table-head download-columns">
          <div class="download-column-select">
            <gt-checkbox
              size="sm"
              :checked="selectedOnPage === visibleTasks.length"
              :indeterminate="selectedOnPage > 0 && selectedOnPage < visibleTasks.length"
              @gt-change="
                (event: CheckedEvent) =>
                  selectTasks(
                    visibleTasks.map((task) => task.id),
                    event.detail.checked
                  )
              "
              ><span class="download-sr-only">选择本页任务</span></gt-checkbox
            >
          </div>
          <span class="download-column-file">文件</span>
          <span class="download-column-progress">大小 / 进度</span>
          <span class="download-column-status">状态</span>
          <span class="download-column-transfer">速度 / 剩余时间</span>
          <span class="download-column-actions">操作</span>
        </div>
        <gt-scrollbar
          v-if="visibleTasks.length"
          class="download-scroll"
          :y="true"
          :smooth-wheel="true"
          :show-on-hover="true"
          :size="6"
        >
          <DownloadRow
            v-for="task in visibleTasks"
            :key="task.id"
            :task="task"
            :checked="selected.has(task.id)"
            :busy="busy"
            @select="(checked) => selectTasks([task.id], checked)"
            @action="(method) => action(method, [task])"
            @details="detailsId = task.id"
            @reveal="run('task.reveal', { task_id: task.id })"
            @contextmenu="(position) => (rowMenu = { ...position, taskId: task.id })"
          />
        </gt-scrollbar>
        <div v-else class="download-empty">
          <h2>{{ tasks.length ? '没有符合条件的任务' : '暂无下载任务' }}</h2>
          <gt-button v-if="!tasks.length" size="sm" :disabled="busy" @gt-click="openAdd"
            >添加链接</gt-button
          >
        </div>
        <footer class="download-footer">
          <div class="download-inline download-totals">
            <strong>{{ bytes(totalSpeed) }}/s</strong>
            <span>运行 {{ active.length }}</span>
            <span>排队 {{ waiting }}</span>
            <span v-if="queue.settings.limit_kib"
              >限速 {{ bytes(queue.settings.limit_kib * 1024) }}/s</span
            >
          </div>
          <div v-if="pages > 1" class="download-inline">
            <gt-button size="sm" variant="ghost" :disabled="page === 1" @gt-click="page--"
              >上一页</gt-button
            >
            <span>{{ page }} / {{ pages }}</span>
            <gt-button size="sm" variant="ghost" :disabled="page === pages" @gt-click="page++"
              >下一页</gt-button
            >
          </div>
        </footer>
      </template>
      <div v-else class="download-empty">
        <h2>{{ loading ? '正在连接下载核心…' : '下载核心未连接' }}</h2>
        <gt-button v-if="!loading" size="sm" @gt-click="refreshPage">重新连接</gt-button>
      </div>
    </section>

    <gt-menu
      v-if="rowMenu && menuTask && !settingsOpen && !addOpen && !removeIds.length && !details"
      :visible="true"
      :x="rowMenu.clientX"
      :y="rowMenu.clientY"
      aria-label="下载任务操作"
      @gt-close="rowMenu = undefined"
    >
      <gt-menu-item @gt-click="copyLink">
        <svg
          slot="icon"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path
            d="m7 5 1.6-1.6a2.8 2.8 0 0 1 4 4L11 9M9 11l-1.6 1.6a2.8 2.8 0 0 1-4-4L5 7m1 3 4-4"
          />
        </svg>
        复制下载链接
      </gt-menu-item>
    </gt-menu>
    <AddDownloadDialog
      v-if="addOpen && queue"
      :api="api"
      :directory="queue.settings.directory"
      :start-on-add="queue.settings.start_on_add"
      :busy="busy"
      :error="feedback?.error ? feedback.text : undefined"
      @add="add"
      @close="addOpen = false"
    />
    <DownloadDetails v-if="details" :task="details" @close="detailsId = ''" />
    <DownloadDialog
      v-if="removeIds.length"
      :title="'移除 ' + removeIds.length + ' 条下载记录？'"
      :width="420"
      :busy="busy"
      :error="feedback?.error ? feedback.text : undefined"
      @close="removeIds = []"
    >
      <p class="download-dialog-description">
        {{
          removingProgress
            ? deleteFiles
              ? '正在下载的任务会先停止，未完成任务的临时文件和已完成任务的文件都会清理。'
              : '正在下载的任务会先停止，未完成任务的临时文件会一并清理。'
            : deleteFiles
              ? '记录将从列表移除，同时删除对应的已下载文件。'
              : '记录将从列表移除，已下载的文件会保留。'
        }}
      </p>
      <gt-checkbox
        aria-label="同时删除已下载文件"
        :checked="deleteFiles"
        :disabled="busy"
        @gt-change="(event: CheckedEvent) => (deleteFiles = event.detail.checked)"
        >同时删除已下载文件</gt-checkbox
      >
      <template #actions>
        <gt-button size="sm" :disabled="busy" @gt-click="removeIds = []">取消</gt-button>
        <gt-button variant="danger" size="sm" :disabled="busy" @gt-click="remove">
          {{ busy ? '正在移除…' : '移除记录' }}
        </gt-button>
      </template>
    </DownloadDialog>
  </main>
</template>
