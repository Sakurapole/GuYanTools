<script lang="ts" setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import MusicIcon from './MusicIcon.vue';
import { MUSIC_THEME_KEY } from './useMusicTheme';

const props = defineProps<{
  open: boolean;
  anchor: HTMLElement | null;
}>();

const emit = defineEmits<{
  close: [];
  regenerate: [];
}>();

const musicTheme = inject(MUSIC_THEME_KEY, null);
const panelRef = ref<HTMLElement>();
const panelStyle = ref<Record<string, string>>({});

const roleSwatches = computed(() => {
  const active = musicTheme?.activeTheme.value;
  if (!active) return [];
  return [
    { key: 'bg', label: '底色', color: active.backgroundColor },
    { key: 'primary', label: '主字', color: active.primaryColor },
    { key: 'accent', label: '强调', color: active.accentColor },
    { key: 'secondary', label: '次字', color: active.secondaryColor },
  ];
});

const extractedSwatches = computed(() => {
  if (!musicTheme) return [];
  const colors = musicTheme.coverColors.value;
  return colors.length > 0 ? colors.slice(0, 5) : musicTheme.representativeColors.value.slice(0, 5);
});

function updatePosition() {
  if (!props.open || !props.anchor) return;
  const rect = props.anchor.getBoundingClientRect();
  const width = panelRef.value?.offsetWidth || 284;
  const height = panelRef.value?.offsetHeight || 286;
  const margin = 12;
  const gap = 10;

  let left = rect.right + gap;
  if (left + width + margin > window.innerWidth) {
    left = rect.right - width;
  }
  if (left < margin) {
    left = Math.max(margin, Math.min(window.innerWidth - width - margin, rect.left));
  }

  let top = rect.bottom - height;
  if (rect.top < window.innerHeight * 0.4) {
    top = rect.bottom + gap;
  }
  if (top + height + margin > window.innerHeight) {
    top = rect.top - gap - height;
  }
  top = Math.max(margin, Math.min(window.innerHeight - height - margin, top));

  panelStyle.value = {
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`,
  };
}

function handlePointerDown(event: PointerEvent) {
  if (!props.open) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (panelRef.value?.contains(target) || props.anchor?.contains(target)) {
    return;
  }
  emit('close');
}

function handleKeydown(event: KeyboardEvent) {
  if (props.open && event.key === 'Escape') {
    event.stopPropagation();
    emit('close');
  }
}

function bindListeners() {
  window.addEventListener('resize', updatePosition);
  window.addEventListener('scroll', updatePosition, true);
  document.addEventListener('pointerdown', handlePointerDown);
  document.addEventListener('keydown', handleKeydown);
}

function unbindListeners() {
  window.removeEventListener('resize', updatePosition);
  window.removeEventListener('scroll', updatePosition, true);
  document.removeEventListener('pointerdown', handlePointerDown);
  document.removeEventListener('keydown', handleKeydown);
}

watch(
  [() => props.open, () => props.anchor],
  async ([open]) => {
    if (open) {
      await nextTick();
      updatePosition();
      bindListeners();
    } else {
      unbindListeners();
    }
  },
  { immediate: true }
);

onBeforeUnmount(unbindListeners);
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && musicTheme"
      ref="panelRef"
      class="music-theme-popover"
      :style="panelStyle"
      role="dialog"
      aria-label="封面主题生成与提取"
      @wheel.stop
    >
      <header class="music-theme-popover__header">
        <div class="music-theme-popover__title-group">
          <strong>{{ musicTheme.displayName.value }}</strong>
          <span class="music-theme-popover__badge">
            {{ musicTheme.isDaylight.value ? '浅色' : '深色' }}
          </span>
        </div>
        <UiIconButton size="sm" aria-label="关闭主题面板" title="关闭" @click="emit('close')">
          <MusicIcon name="close" />
        </UiIconButton>
      </header>

      <p
        v-if="musicTheme.enabled.value && musicTheme.description.value"
        class="music-theme-popover__desc"
      >
        {{ musicTheme.description.value }}
      </p>

      <div class="music-theme-popover__toggle-row">
        <div class="music-theme-popover__toggle-copy">
          <span>随封面提取主题</span>
          <small :title="musicTheme.sourceLabel.value"
            >来源 · {{ musicTheme.sourceLabel.value }}</small
          >
        </div>
        <UiSwitch
          :model-value="musicTheme.enabled.value"
          aria-label="随封面提取主题"
          @update:model-value="musicTheme.setEnabled($event)"
        />
      </div>

      <div class="music-theme-popover__section">
        <div class="music-theme-popover__section-head">
          <span>封面提取主色</span>
          <small>
            {{
              musicTheme.extracting.value
                ? '提取中…'
                : extractedSwatches.length
                  ? `${extractedSwatches.length} 色`
                  : '种子生成'
            }}
          </small>
        </div>
        <div class="music-theme-popover__swatches">
          <template v-if="extractedSwatches.length">
            <span
              v-for="(hex, idx) in extractedSwatches"
              :key="`${hex}-${idx}`"
              class="music-theme-popover__dot"
              :style="{ backgroundColor: hex }"
              :title="hex"
            />
          </template>
          <span v-else class="music-theme-popover__placeholder"
            >使用当前曲目种子自动生成和声色板</span
          >
        </div>
      </div>

      <div class="music-theme-popover__section">
        <div class="music-theme-popover__section-head">
          <span>生成主题配色</span>
          <small v-if="musicTheme.variant.value > 0"
            >变体 #{{ musicTheme.variant.value + 1 }}</small
          >
        </div>
        <div class="music-theme-popover__roles">
          <div
            v-for="role in roleSwatches"
            :key="role.key"
            class="music-theme-popover__role"
            :title="`${role.label} ${role.color}`"
          >
            <span class="music-theme-popover__role-chip" :style="{ backgroundColor: role.color }" />
            <span>{{ role.label }}</span>
          </div>
        </div>
      </div>

      <footer class="music-theme-popover__actions">
        <UiButton size="sm" variant="primary" block @click="emit('regenerate')">
          重新生成配色
        </UiButton>
        <UiButton
          v-if="musicTheme.variant.value > 0"
          size="sm"
          variant="secondary"
          @click="musicTheme.resetVariant()"
        >
          重置
        </UiButton>
      </footer>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
:global(.music-theme-popover) {
  --ui-text-primary: var(--music-ink, var(--theme-ink));
  --ui-text-secondary: var(--music-ink-secondary, var(--theme-ink-secondary));
  --ui-text-muted: var(--music-ink-muted, var(--theme-ink-muted));
  --ui-primary-color: var(--music-accent, var(--theme-primary-bg));
  --ui-border-subtle: var(--music-border, var(--theme-border));
  --ui-button-primary-bg: var(--music-button-primary-bg, var(--theme-action-bg));
  --ui-button-primary-hover-bg: var(--music-button-primary-hover-bg, var(--theme-action-hover));
  --ui-button-primary-text: var(--music-button-primary-text, var(--theme-action-text));
  --ui-button-primary-border: var(--music-button-primary-border, var(--theme-action-bg));
  --ui-button-primary-shadow: var(--music-button-primary-shadow, none);
  --ui-button-secondary-bg: var(--music-button-secondary-bg, var(--theme-surface-muted));
  --ui-button-secondary-hover-bg: var(
    --music-button-secondary-hover-bg,
    var(--theme-surface-muted)
  );
  --ui-button-secondary-text: var(--music-ink, var(--theme-ink));
  --ui-button-secondary-border: var(--music-button-secondary-border, var(--theme-border));
  --ui-button-secondary-hover-border: var(
    --music-button-secondary-hover-border,
    var(--theme-border)
  );
  --ui-icon-button-text: var(--music-ink-secondary, var(--theme-ink-secondary));
  --ui-icon-button-hover-text: var(--music-ink, var(--theme-ink));
  --ui-icon-button-hover-bg: var(--music-ghost-hover-bg, transparent);
  --gt-switch-background: var(--music-switch-bg, var(--theme-border));
  --gt-switch-thumb-background: var(--music-switch-thumb, var(--theme-surface));

  position: fixed;
  z-index: var(--ui-z-popover, 1200);
  width: 284px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  box-sizing: border-box;
  border-radius: 14px;
  border: 1px solid var(--music-border, var(--theme-border));
  background: var(--music-surface-strong, var(--ui-surface-dialog));
  color: var(--music-ink, var(--ui-text-primary));
  box-shadow: var(--music-popover-shadow, var(--ui-panel-shadow));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  transition:
    background-color 240ms ease,
    border-color 240ms ease,
    color 220ms ease;
}

:global(.music-theme-popover__header) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

:global(.music-theme-popover__title-group) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

:global(.music-theme-popover__title-group strong) {
  font-size: 14px;
  font-weight: 650;
  color: var(--music-ink, var(--ui-text-primary));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

:global(.music-theme-popover__badge) {
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--music-border-accent-soft, var(--music-border));
  background: var(--music-hover-bg, transparent);
  color: var(--music-accent-ink, var(--music-ink-secondary));
  font-size: 11px;
  font-weight: 600;
}

:global(.music-theme-popover__desc) {
  margin: 0;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid var(--music-border, var(--theme-border));
  background: var(--music-surface-panel-muted, transparent);
  color: var(--music-ink-secondary, var(--ui-text-secondary));
  font-size: 11.5px;
  line-height: 1.5;
}

:global(.music-theme-popover__toggle-row) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

:global(.music-theme-popover__toggle-copy) {
  display: grid;
  min-width: 0;
  gap: 2px;
}

:global(.music-theme-popover__toggle-copy span) {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--music-ink, var(--ui-text-primary));
}

:global(.music-theme-popover__toggle-copy small) {
  font-size: 11px;
  color: var(--music-ink-muted, var(--ui-text-muted));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

:global(.music-theme-popover__section) {
  display: grid;
  gap: 7px;
}

:global(.music-theme-popover__section-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--music-ink-secondary, var(--ui-text-secondary));
}

:global(.music-theme-popover__section-head small) {
  font-size: 11px;
  color: var(--music-ink-muted, var(--ui-text-muted));
}

:global(.music-theme-popover__swatches) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 22px;
}

:global(.music-theme-popover__dot) {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1px solid var(--music-border, var(--theme-border));
  box-shadow: inset 0 1px 0 var(--music-highlight, rgba(255, 255, 255, 0.2));
  box-sizing: border-box;
}

:global(.music-theme-popover__placeholder) {
  font-size: 11px;
  color: var(--music-ink-muted, var(--ui-text-muted));
}

:global(.music-theme-popover__roles) {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

:global(.music-theme-popover__role) {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 6px 4px;
  border-radius: 9px;
  border: 1px solid var(--music-border, var(--theme-border));
  background: var(--music-surface-panel-muted, transparent);
  font-size: 10.5px;
  color: var(--music-ink-secondary, var(--ui-text-secondary));
}

:global(.music-theme-popover__role-chip) {
  width: 100%;
  height: 16px;
  border-radius: 5px;
  border: 1px solid var(--music-border, var(--theme-border));
  box-sizing: border-box;
}

:global(.music-theme-popover__actions) {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
}

:global(.music-theme-popover__actions > gt-button:first-child) {
  flex: 1 1 auto;
}

:global(.music-theme-popover__actions > gt-button) {
  backdrop-filter: var(--music-control-acrylic-filter, blur(16px) saturate(1.5));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, blur(16px) saturate(1.5));
}
</style>
