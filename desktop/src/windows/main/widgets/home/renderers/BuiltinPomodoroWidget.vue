<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import type { WidgetRenderItem } from '../widget_size';
import type { PomodoroWidgetConfig } from '../../../types/grid';
import { resolveWidgetSizeTier } from '../widget_size';
import UiButton from '../../../components/ui/UiButton.vue';
import { normalizeWidgetConfig } from '../registry';

const props = withDefaults(
  defineProps<{
    item: WidgetRenderItem;
    interactive?: boolean;
  }>(),
  {
    interactive: true,
  }
);

type PomodoroMode = 'focus' | 'shortBreak' | 'longBreak';

type PomodoroRuntimeState = {
  mode: PomodoroMode;
  endAt: number | null;
  remainingMs: number;
  completedFocusSessions: number;
};

const config = computed(
  () => normalizeWidgetConfig('pomodoro', props.item.widgetConfig) as PomodoroWidgetConfig
);
const sizeTier = computed(() => resolveWidgetSizeTier(props.item.colSpan, props.item.rowSpan));
const miniature = computed(
  () => props.item.wall && (props.item.colSpan === 1 || props.item.rowSpan === 1)
);
const isCompact = computed(() => sizeTier.value === 'compact' || miniature.value);
const isLarge = computed(() => sizeTier.value === 'expanded');
const tickTimer = ref<number | null>(null);
const runtime = reactive<PomodoroRuntimeState>({
  mode: 'focus',
  endAt: null,
  remainingMs: config.value.workMinutes * 60 * 1000,
  completedFocusSessions: 0,
});

const storageKey = computed(() => `home-widget-pomodoro:${props.item.id}`);

function getModeDurationMs(mode: PomodoroMode) {
  if (mode === 'shortBreak') return config.value.shortBreakMinutes * 60 * 1000;
  if (mode === 'longBreak') return config.value.longBreakMinutes * 60 * 1000;
  return config.value.workMinutes * 60 * 1000;
}

function persistState() {
  if (!props.interactive) return;
  localStorage.setItem(storageKey.value, JSON.stringify(runtime));
}

function hydrateState() {
  if (!props.interactive) return;
  const raw = localStorage.getItem(storageKey.value);
  if (!raw) {
    runtime.remainingMs = getModeDurationMs(runtime.mode);
    return;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<PomodoroRuntimeState>;
    runtime.mode =
      parsed.mode === 'shortBreak' || parsed.mode === 'longBreak' ? parsed.mode : 'focus';
    runtime.endAt = typeof parsed.endAt === 'number' ? parsed.endAt : null;
    runtime.remainingMs =
      typeof parsed.remainingMs === 'number' ? parsed.remainingMs : getModeDurationMs(runtime.mode);
    runtime.completedFocusSessions =
      typeof parsed.completedFocusSessions === 'number' ? parsed.completedFocusSessions : 0;
  } catch {
    runtime.mode = 'focus';
    runtime.endAt = null;
    runtime.remainingMs = getModeDurationMs('focus');
    runtime.completedFocusSessions = 0;
  }
}

function emitNotification() {
  if (!props.interactive || !config.value.enableNotification) {
    return;
  }

  const message = runtime.mode === 'focus' ? '休息结束，继续专注。' : '开始休息一下。';
  window.notificationApi
    ?.show({
      type: 'text',
      size: 'sm',
      title: `${props.item.label} 已完成`,
      message,
      duration: 5000,
    })
    .catch(() => {
      /* ignore */
    });
}

function resetForMode(mode: PomodoroMode) {
  runtime.mode = mode;
  runtime.endAt = null;
  runtime.remainingMs = getModeDurationMs(mode);
  persistState();
}

function advanceMode() {
  const wasFocus = runtime.mode === 'focus';
  if (wasFocus) {
    runtime.completedFocusSessions += 1;
    const useLongBreak = runtime.completedFocusSessions % config.value.longBreakInterval === 0;
    runtime.mode = useLongBreak ? 'longBreak' : 'shortBreak';
  } else {
    runtime.mode = 'focus';
  }

  runtime.endAt = null;
  runtime.remainingMs = getModeDurationMs(runtime.mode);
  emitNotification();

  if (config.value.autoStartNext && props.interactive) {
    runtime.endAt = Date.now() + runtime.remainingMs;
  }

  persistState();
}

function syncRemaining() {
  if (!runtime.endAt) return;
  const remaining = runtime.endAt - Date.now();
  runtime.remainingMs = Math.max(0, remaining);

  if (remaining <= 0) {
    advanceMode();
  } else {
    persistState();
  }
}

function toggleTimer() {
  if (!props.interactive) return;
  if (runtime.endAt) {
    syncRemaining();
    runtime.endAt = null;
    persistState();
    return;
  }

  runtime.endAt = Date.now() + runtime.remainingMs;
  persistState();
}

function resetTimer() {
  if (!props.interactive) return;
  resetForMode(runtime.mode);
}

function setMode(mode: PomodoroMode) {
  if (!props.interactive) return;
  resetForMode(mode);
}

const remainingText = computed(() => {
  const totalSeconds = Math.ceil(runtime.remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
});

const modeLabel = computed(() => {
  if (runtime.mode === 'shortBreak') return '短休息';
  if (runtime.mode === 'longBreak') return '长休息';
  return '专注';
});

watch(
  () => props.item.widgetConfig,
  () => {
    if (!runtime.endAt) {
      runtime.remainingMs = getModeDurationMs(runtime.mode);
    }
  },
  { deep: true }
);

onMounted(() => {
  hydrateState();
  if (!props.interactive) return;
  tickTimer.value = window.setInterval(() => {
    syncRemaining();
  }, 1000);
  syncRemaining();
});

onBeforeUnmount(() => {
  if (tickTimer.value) {
    clearInterval(tickTimer.value);
  }
});
</script>

<template>
  <div
    class="pomodoro-widget"
    :class="{
      'pomodoro-widget--wall': item.wall,
      'pomodoro-widget--mini': miniature,
      'pomodoro-widget--compact': isCompact,
      'pomodoro-widget--large': isLarge,
    }"
  >
    <div class="pomodoro-widget__header">
      <span class="pomodoro-widget__eyebrow">{{ modeLabel }}</span>
      <span v-if="!isCompact" class="pomodoro-widget__meta"
        >已完成 {{ runtime.completedFocusSessions }} 次</span
      >
    </div>

    <div class="pomodoro-widget__time">{{ remainingText }}</div>

    <div v-if="!isCompact" class="pomodoro-widget__modes">
      <UiButton
        type="button"
        variant="ghost"
        :class="{ active: runtime.mode === 'focus' }"
        @click.stop="setMode('focus')"
        @pointerdown.stop
        >专注</UiButton
      >
      <UiButton
        type="button"
        variant="ghost"
        :class="{ active: runtime.mode === 'shortBreak' }"
        @click.stop="setMode('shortBreak')"
        @pointerdown.stop
        >短休</UiButton
      >
      <UiButton
        type="button"
        variant="ghost"
        :class="{ active: runtime.mode === 'longBreak' }"
        @click.stop="setMode('longBreak')"
        @pointerdown.stop
        >长休</UiButton
      >
    </div>

    <div class="pomodoro-widget__actions">
      <UiButton
        type="button"
        variant="ghost"
        class="primary"
        @click.stop="toggleTimer"
        @pointerdown.stop
      >
        {{ runtime.endAt ? '暂停' : '开始' }}
      </UiButton>
      <UiButton
        v-if="!isCompact"
        type="button"
        variant="ghost"
        @click.stop="resetTimer"
        @pointerdown.stop
        >重置</UiButton
      >
    </div>

    <div v-if="isLarge" class="pomodoro-widget__footer">
      <span>工作 {{ config.workMinutes }} 分钟</span>
      <span>休息 {{ config.shortBreakMinutes }} / {{ config.longBreakMinutes }} 分钟</span>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.pomodoro-widget {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  height: 100%;
  padding: 16px;
  box-sizing: border-box;
  color: var(--widget-text-primary, #fff7ed);
}

.pomodoro-widget__header,
.pomodoro-widget__footer,
.pomodoro-widget__actions,
.pomodoro-widget__modes {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pomodoro-widget__eyebrow,
.pomodoro-widget__meta,
.pomodoro-widget__footer {
  font-size: 12px;
  opacity: 0.88;
}

.pomodoro-widget__time {
  font-size: 34px;
  font-weight: 800;
  letter-spacing: 0.08em;
  font-variant-numeric: tabular-nums;
}

.pomodoro-widget__modes :is(gt-button),
.pomodoro-widget__actions :is(gt-button) {
  border: none;
  border-radius: 999px;
  padding: 7px 12px;
  background: color-mix(in srgb, var(--widget-text-primary, #fff7ed) 14%, transparent);
  color: inherit;
  cursor: pointer;
  min-height: auto;
  transform: none;
}

.pomodoro-widget__modes :is(gt-button).active,
.pomodoro-widget__actions :is(gt-button).primary {
  background: color-mix(in srgb, var(--widget-text-primary, #fff7ed) 26%, transparent);
}

.pomodoro-widget--compact .pomodoro-widget__time {
  font-size: 28px;
}

.pomodoro-widget--wall {
  gap: 6px;
  padding: 12px 16px;
  .pomodoro-widget__time {
    font-size: 36px;
    font-weight: 650;
    letter-spacing: 0;
    line-height: 1.1;
  }
  .pomodoro-widget__actions,
  .pomodoro-widget__modes {
    justify-content: flex-start;
    gap: 4px;
    gt-button {
      flex: 1;
      height: 32px;
      min-width: 0;
      padding: 0;
      border-radius: 0;
      --ui-button-ghost-text: var(--widget-text-primary, #fff7ed);
    }
    gt-button::part(base) {
      padding: 0 5px;
      min-height: 0;
      height: 100%;
      width: 100%;
      border-radius: 0;
    }
  }
  .pomodoro-widget__modes gt-button.active,
  .pomodoro-widget__actions gt-button.primary {
    background: color-mix(in srgb, currentColor 30%, transparent);
  }
  &.pomodoro-widget--compact {
    .pomodoro-widget__time {
      font-size: 30px;
    }
  }
}

.pomodoro-widget--wall.pomodoro-widget--mini {
  justify-content: center;
  gap: 5px;
  padding: 5px;
  .pomodoro-widget__header {
    display: none;
  }
  .pomodoro-widget__time {
    text-align: center;
    font-size: 18px;
  }
  .pomodoro-widget__actions gt-button {
    height: 26px;
  }
}
</style>
