<script setup lang="ts">
import { computed } from 'vue';
import type { RemoteContextMenuDetail } from '@guyantools/plugin-sdk';
import { useWidget } from '@guyantools/plugin-sdk/vue';
import {
  bytes,
  canAct,
  eta,
  statusLabels,
  transferPercent,
  type CheckedEvent,
  type Task,
  type TaskAction,
} from './download';

const props = defineProps<{ task: Task; checked: boolean; busy: boolean }>();
const emit = defineEmits<{
  select: [checked: boolean];
  action: [action: TaskAction];
  details: [];
  reveal: [];
  contextmenu: [position: RemoteContextMenuDetail];
}>();
const { supportsContextMenu } = useWidget();
const openContextMenu = (event: CustomEvent<RemoteContextMenuDetail>) =>
  emit('contextmenu', event.detail);
const task = computed(() => props.task);
const source = computed(() => new URL(task.value.url).host);
const done = computed(() => task.value.status === 'Done');
const percent = computed(() => transferPercent(task.value));
const percentText = computed(() => (done.value ? '100%' : percent.value.toFixed(1) + '%'));
const speed = computed(() => (task.value.speed ? bytes(task.value.speed) + '/s' : '—'));
const remaining = computed(() => {
  if (task.value.status === 'Downloading') return eta(task.value) || '—';
  return statusLabels[task.value.status];
});
const amount = computed(() => {
  const { received, total } = task.value;
  if (done.value) return bytes(received);
  if (total !== null) return bytes(received) + ' / ' + bytes(total);
  return received ? bytes(received) + ' 已下载' : '等待文件大小';
});
const segments = computed(() => task.value.segments ?? []);
const progressBars = computed(() => {
  if (!segments.value.length) return [{ flexGrow: 1, fill: percent.value }];
  const total = segments.value.reduce((sum, segment) => sum + segment.total, 0);
  return segments.value.map((segment) => ({
    flexGrow: segment.total / total,
    fill: done.value ? 100 : Math.min(100, (100 * segment.received) / segment.total),
  }));
});
const segmentSummary = computed(() => {
  if (task.value.connections === 1 && !segments.value.length) return '单连接';
  if (task.value.connections) return task.value.connections + ' 路并发';
  if (!segments.value.length) return '';
  const complete = done.value
    ? segments.value.length
    : segments.value.filter(({ received, total }) => received >= total).length;
  return complete + '/' + segments.value.length + ' 段完成';
});
</script>

<template>
  <article
    class="download-row download-columns"
    :data-selected="checked"
    :data-status="task.status"
    :aria-label="task.name"
    :onContextmenu="supportsContextMenu ? openContextMenu : undefined"
  >
    <div class="download-column-select">
      <gt-checkbox
        :checked="checked"
        size="sm"
        @gt-change="(event: CheckedEvent) => emit('select', event.detail.checked)"
        ><span class="download-sr-only">选择 {{ task.name }}</span></gt-checkbox
      >
    </div>
    <div class="download-column-file">
      <span class="download-file-icon" aria-hidden="true">
        <gt-file-icon :name="task.name" />
      </span>
      <div class="download-file-text">
        <gt-button
          class="download-file-name"
          variant="ghost"
          size="sm"
          :title="task.name"
          :aria-label="'查看下载详情 ' + task.name"
          @gt-click="emit('details')"
          >{{ task.name }}</gt-button
        >
        <div class="download-file-meta">
          <small :title="source">{{ source }}</small>
          <small
            v-if="task.error"
            :title="task.error"
            :class="{ 'download-error': task.status === 'Failed' }"
          >
            {{ task.error }}
          </small>
          <small v-else-if="task.resumable && task.status === 'Paused'">可续传</small>
        </div>
      </div>
    </div>
    <div class="download-column-progress">
      <strong>{{ done ? amount : task.total !== null ? percentText : '—' }}</strong>
      <small>{{ done ? percentText : amount }}</small>
    </div>
    <div class="download-column-status">
      <gt-tag-chip
        :label="statusLabels[task.status]"
        color="var(--download-progress-color)"
        :subtle="true"
      />
      <small v-if="task.attempt && task.status === 'Retrying'">第 {{ task.attempt }} 次</small>
    </div>
    <div class="download-column-transfer">
      <strong>{{ speed }}</strong>
      <small>{{ remaining }}</small>
    </div>
    <div class="download-column-actions">
      <gt-button
        v-if="done"
        class="download-reveal"
        variant="ghost"
        size="sm"
        :disabled="busy"
        @gt-click="emit('reveal')"
      >
        <svg slot="prefix" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M1.5 12V4h4l1.5 1.5h7v2M1.5 12l2-4.5h11.25l-2 4.5Z" />
        </svg>
        打开位置
      </gt-button>
      <gt-button
        v-else-if="canAct(task, 'start')"
        variant="ghost"
        size="sm"
        :disabled="busy"
        @gt-click="emit('action', 'start')"
      >
        <gt-morph-icon slot="prefix" shape="play" aria-hidden="true" />
        {{ task.status === 'Failed' ? '重试' : task.received ? '继续' : '开始' }}
      </gt-button>
      <gt-button
        v-else-if="canAct(task, 'pause')"
        variant="ghost"
        size="sm"
        :disabled="busy"
        @gt-click="emit('action', 'pause')"
      >
        <gt-morph-icon slot="prefix" shape="pause" aria-hidden="true" />
        暂停
      </gt-button>
      <gt-button variant="ghost" size="sm" :disabled="busy" @gt-click="emit('action', 'remove')">
        <svg slot="prefix" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 4h10M6 4V2.5h4V4M4.5 4l.5 9h6l.5-9M7 6.5v4M9 6.5v4" />
        </svg>
        {{ done ? '删除记录' : '删除' }}
      </gt-button>
    </div>
    <div class="download-segments">
      <div
        class="download-progress-track"
        role="progressbar"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-label="task.name + ' 的下载进度'"
        :aria-valuenow="task.total === null ? undefined : percent"
        :aria-valuetext="task.total === null ? amount : percentText + '，' + amount"
      >
        <span
          v-for="(bar, index) in progressBars"
          :key="index"
          class="download-progress-segment"
          :style="{ flexGrow: bar.flexGrow, '--download-segment-fill': bar.fill + '%' }"
          :title="
            segments.length ? '第 ' + (index + 1) + ' 段：' + bar.fill.toFixed(1) + '%' : undefined
          "
        />
      </div>
      <small v-if="segmentSummary">{{ segmentSummary }}</small>
    </div>
  </article>
</template>
