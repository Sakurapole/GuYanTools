<script lang="ts" setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import { useWidget } from '@guyantools/plugin-sdk/vue';
import type { AutoHotkeyStatus, PluginAutoHotkeyApi } from '@guyantools/plugin-sdk';

const props = defineProps<{ ahk: PluginAutoHotkeyApi; allowed: boolean; canPick: boolean }>();
const page = useWidget();
const status = ref<AutoHotkeyStatus>();
const busy = ref<'pick' | 'start' | 'stop'>();
const error = ref('');
const running = computed(() => status.value?.running.includes('clock') ?? false);
const hint = computed(() => {
  if (!props.allowed) return '请在插件详情中允许「运行 AutoHotkey v2 脚本」，并使用完整运行模式。';
  if (!props.ahk) return '请更新 GuYanTools 以使用 AutoHotkey。';
  if (error.value) return error.value;
  if (!status.value) return '正在查找 AutoHotkey v2…';
  if (!status.value.supported) return '此热键仅支持 Windows。';
  if (!status.value.available)
    return props.canPick
      ? '请安装 AutoHotkey v2，或选择可信的 AutoHotkey64.exe 或 AutoHotkey32.exe。'
      : '未找到 AutoHotkey v2。请安装到默认位置，或允许「打开选择器」后手动选择。';
  return running.value
    ? '热键已启用。关闭这个页面时会自动停止。'
    : '启动后，按下组合键即可在鼠标旁查看时间。';
});

let timer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
let revision = 0;

async function refresh() {
  if (disposed || !props.allowed || !props.ahk) return;
  clearTimeout(timer);
  const request = ++revision;
  try {
    const next = await props.ahk.getStatus();
    if (disposed || request !== revision) return;
    status.value = next;
    if (page.visible && running.value) timer = setTimeout(refresh, 2500);
  } catch {
    if (!disposed && request === revision)
      error.value = '无法读取运行状态，请检查插件权限后重新打开。';
  }
}

async function run(action: 'start' | 'stop' | 'pick') {
  if (busy.value || !props.allowed || disposed) return;
  busy.value = action;
  error.value = '';
  clearTimeout(timer);
  revision++;
  try {
    if (action === 'pick') await props.ahk.pickInterpreter();
    if (action === 'start') await props.ahk.start({ scriptId: 'clock', args: ['现在'] });
    if (action === 'stop') await props.ahk.stop('clock');
  } catch {
    error.value =
      action === 'pick'
        ? '请选择 AutoHotkey v2 目录中的 AutoHotkey64.exe 或 AutoHotkey32.exe。'
        : '热键操作失败，请检查脚本、解释器和插件日志。';
  } finally {
    await refresh();
    busy.value = undefined;
  }
}

watch(
  () => page.visible,
  (visible) => {
    clearTimeout(timer);
    if (visible && !busy.value) void refresh();
  },
  { immediate: true }
);
onUnmounted(() => {
  disposed = true;
  clearTimeout(timer);
  if (running.value || busy.value === 'start') void props.ahk.stop('clock').catch(() => {});
});
</script>

<template>
  <main class="clock-page">
    <section class="clock">
      <h1>快捷时钟</h1>
      <p>用全局热键显示当前时间，两秒后自动消失。</p>
      <div class="keyboard" :class="{ active: running }">
        <div class="keys" aria-label="Ctrl + Alt + Shift + T">
          <span>Ctrl</span><span>Alt</span><span>Shift</span><span class="letter">T</span>
        </div>
        <div class="controls">
          <span class="state"><span class="led"></span>{{ running ? '运行中' : '未运行' }}</span>
          <button
            type="button"
            :class="{ start: !running }"
            :disabled="!!busy || (!running && !status?.available)"
            @click="run(running ? 'stop' : 'start')"
          >
            {{ busy === 'start' ? '正在启动…' : running ? '停止热键' : '启动热键' }}
          </button>
        </div>
      </div>
      <div class="interpreter">
        <div>
          <h2>AutoHotkey v2</h2>
          <p>{{ status?.name || (allowed ? '未找到解释器' : '未授权') }}</p>
        </div>
        <button
          type="button"
          :disabled="!canPick || !status?.supported || !!busy || running"
          @click="run('pick')"
        >
          {{ status?.available ? '更换解释器' : '选择解释器' }}
        </button>
      </div>
      <p class="hint" role="status">{{ hint }}</p>
    </section>
  </main>
</template>
