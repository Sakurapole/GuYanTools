<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { FileGrant, PluginRuntimeApi } from '@guyantools/plugin-sdk';
import {
  clockMinutes,
  clockTime,
  errorText,
  type CheckedEvent,
  type Schedule,
  type Settings,
  type ValueEvent,
} from './download';

const props = defineProps<{ api: PluginRuntimeApi; settings: Settings; busy: boolean }>();
const emit = defineEmits<{
  save: [
    value: Partial<Omit<Settings, 'directory'>> & {
      directoryGrantId?: string;
      clear_directory?: boolean;
    },
  ];
}>();

const transferFields = [
  { key: 'parallel', label: '同时下载数', min: 1, max: 6, hint: '同时运行的下载任务数，1–6 个。' },
  {
    key: 'connections',
    label: '单任务连接数',
    min: 1,
    max: 16,
    hint: '支持分段的文件最多使用 1–16 个连接。',
  },
  {
    key: 'limit_kib',
    label: '总下载限速',
    min: 0,
    max: 1048576,
    hint: '所有下载共享上限，单位 KiB/s，填 0 取消限速。',
  },
  {
    key: 'retries',
    label: '自动重试次数',
    min: 0,
    max: 10,
    hint: '连接中断或服务器暂时不可用后自动重试。',
  },
  {
    key: 'timeout_seconds',
    label: '网络超时',
    min: 5,
    max: 180,
    hint: '连接与每次读取的等待时间，单位秒。',
  },
] as const;
const draft = reactive({
  parallel: String(props.settings.parallel),
  connections: String(props.settings.connections),
  limit_kib: String(props.settings.limit_kib),
  retries: String(props.settings.retries),
  timeout_seconds: String(props.settings.timeout_seconds),
  start_on_add: props.settings.start_on_add,
  scheduled: props.settings.schedule.enabled,
  start: clockTime(props.settings.schedule.start_minute),
  end: clockTime(props.settings.schedule.end_minute),
});
const original = { ...props.settings, schedule: { ...props.settings.schedule } };
const grant = ref<FileGrant>();
const clearDirectory = ref(false);
const picking = ref(false);
const error = ref('');
const path = computed(() =>
  clearDirectory.value ? '' : grant.value?.rootPath || props.settings.directory
);

async function pickDirectory() {
  picking.value = true;
  error.value = '';
  try {
    const next = await props.api.files.pickDirectoryGrant('write');
    if (next) {
      grant.value = next;
      clearDirectory.value = false;
    }
  } catch (reason) {
    error.value = errorText(reason);
  } finally {
    picking.value = false;
  }
}

function save() {
  for (const { key, label, min, max } of transferFields) {
    const value = Number(draft[key]);
    if (!/^\d+$/.test(draft[key]) || value < min || value > max) {
      error.value = label + '应在 ' + min + '–' + max + ' 之间。';
      return;
    }
  }
  const start = clockMinutes(draft.start);
  const end = clockMinutes(draft.end);
  if (draft.scheduled && (!Number.isInteger(start) || !Number.isInteger(end) || start === end)) {
    error.value = '请选择不同的开始时间和停止时间。';
    return;
  }
  error.value = '';
  const patch: Partial<Omit<Settings, 'directory'>> & {
    directoryGrantId?: string;
    clear_directory?: boolean;
  } = {};
  for (const { key } of transferFields) {
    const value = Number(draft[key]);
    if (value !== original[key]) patch[key] = value;
  }
  if (draft.start_on_add !== original.start_on_add) patch.start_on_add = draft.start_on_add;
  const schedule: Schedule = { enabled: draft.scheduled, start_minute: start, end_minute: end };
  if (
    schedule.enabled !== original.schedule.enabled ||
    schedule.start_minute !== original.schedule.start_minute ||
    schedule.end_minute !== original.schedule.end_minute
  )
    patch.schedule = schedule;
  if (grant.value) patch.directoryGrantId = grant.value.id;
  else if (clearDirectory.value) patch.clear_directory = true;
  emit('save', patch);
}
</script>

<template>
  <section class="download-board download-settings" aria-label="下载设置">
    <gt-scrollbar
      class="download-scroll"
      :y="true"
      :smooth-wheel="true"
      :show-on-hover="true"
      :size="6"
    >
      <div class="download-settings-content">
        <section>
          <h2>保存与添加</h2>
          <gt-setting-row label="默认保存目录" hint="新任务可以单独选择其他目录。">
            <div class="download-directory download-settings-directory">
              <span :title="path">{{ path || '未设置' }}</span>
              <gt-button size="sm" :disabled="busy || picking" @gt-click="pickDirectory"
                >选择目录</gt-button
              >
              <gt-button
                v-if="path"
                variant="ghost"
                size="sm"
                :disabled="busy || picking"
                @gt-click="
                  grant = undefined;
                  clearDirectory = true;
                "
                >清除</gt-button
              >
            </div>
          </gt-setting-row>
          <gt-setting-row label="添加后进入下载队列" hint="关闭时，新任务以暂停状态添加。">
            <gt-switch
              :checked="draft.start_on_add"
              :disabled="busy"
              aria-label="添加后进入下载队列"
              @gt-change="(event: CheckedEvent) => (draft.start_on_add = event.detail.checked)"
            />
          </gt-setting-row>
        </section>
        <section>
          <h2>连接与限速</h2>
          <gt-setting-row
            v-for="field in transferFields"
            :key="field.key"
            :label="field.label"
            :hint="field.hint"
          >
            <gt-input
              class="download-setting-number"
              type="number"
              size="sm"
              :min="String(field.min)"
              :max="String(field.max)"
              :value="draft[field.key]"
              :disabled="busy"
              :aria-label="field.label"
              @gt-input="(event: ValueEvent) => (draft[field.key] = event.detail.value)"
            />
          </gt-setting-row>
        </section>
        <section>
          <h2>定时队列</h2>
          <gt-setting-row
            label="启用定时下载"
            hint="按本机时间每天运行。停止时间较早时，队列运行到次日。"
          >
            <gt-switch
              :checked="draft.scheduled"
              :disabled="busy"
              aria-label="启用定时下载"
              @gt-change="(event: CheckedEvent) => (draft.scheduled = event.detail.checked)"
            />
          </gt-setting-row>
          <template v-if="draft.scheduled">
            <gt-setting-row label="开始时间">
              <gt-time-picker
                class="download-setting-time"
                :value="draft.start"
                :minute-step="1"
                :disabled="busy"
                aria-label="开始时间"
                @gt-change="(event: ValueEvent) => (draft.start = event.detail.value)"
              />
            </gt-setting-row>
            <gt-setting-row label="停止时间">
              <gt-time-picker
                class="download-setting-time"
                :value="draft.end"
                :minute-step="1"
                :disabled="busy"
                aria-label="停止时间"
                @gt-change="(event: ValueEvent) => (draft.end = event.detail.value)"
              />
            </gt-setting-row>
          </template>
          <p>定时下载在应用运行期间生效。重开应用后，可从队列继续上次未完成的任务。</p>
        </section>
      </div>
    </gt-scrollbar>
    <footer class="download-footer download-settings-footer">
      <p v-if="error" class="download-error" role="alert">{{ error }}</p>
      <gt-button variant="primary" :disabled="busy || picking" @gt-click="save">
        {{ busy ? '正在保存…' : '保存设置' }}
      </gt-button>
    </footer>
  </section>
</template>
