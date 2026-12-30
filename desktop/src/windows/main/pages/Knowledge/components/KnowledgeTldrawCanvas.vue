<script setup lang="ts">
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useAppConfigStore } from '../../../stores/app_config_store';
import {
  normalizeKnowledgeTldrawSnapshot,
  type KnowledgeTldrawDocument,
} from '../tldraw/knowledge_tldraw_codec';
import { KnowledgeTldrawApp } from '../tldraw/KnowledgeTldrawApp';

const props = defineProps<{
  pageId: string;
  modelValue: KnowledgeTldrawDocument;
  dirty?: boolean;
  saving?: boolean;
  readonly?: boolean;
  zoom?: number;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: KnowledgeTldrawDocument): void;
  (event: 'save'): void;
  (event: 'zoom-change', value: number): void;
}>();

const appConfigStore = useAppConfigStore();
const tldrawLicenseKey = computed(
  () => appConfigStore.config.features.knowledge.tldrawLicenseKey?.trim() || undefined
);
const host = ref<HTMLElement | null>(null);
let root: Root | null = null;
let mountedPageId = '';
let removeConfigListener: (() => void) | undefined;

function renderIsland() {
  if (!root || !props.modelValue) return;
  root.render(
    createElement(KnowledgeTldrawApp, {
      key: props.pageId,
      snapshot: normalizeKnowledgeTldrawSnapshot(props.modelValue.document),
      readonly: Boolean(props.readonly),
      onDocumentChange: (document) => {
        emit('update:modelValue', {
          type: 'guyantools.knowledge-tldraw-page',
          version: 1,
          document,
          updatedAt: new Date().toISOString(),
        });
      },
      zoom: props.zoom ?? 1,
      onZoomChange: (value) => emit('zoom-change', value),
      licenseKey: tldrawLicenseKey.value,
    })
  );
  mountedPageId = props.pageId;
}

onMounted(() => {
  if (!host.value) return;
  root = createRoot(host.value);
  renderIsland();
  removeConfigListener = window.appConfigApi?.onDidChange((nextConfig) => {
    appConfigStore.hydrate(nextConfig);
  });
});

watch(
  () => [props.pageId, props.readonly, props.zoom, tldrawLicenseKey.value] as const,
  () => {
    if (props.pageId !== mountedPageId || root) renderIsland();
  }
);

onBeforeUnmount(() => {
  removeConfigListener?.();
  removeConfigListener = undefined;
  root?.unmount();
  root = null;
  mountedPageId = '';
});
</script>

<template>
  <section class="knowledge-tldraw-canvas" aria-label="Knowledge canvas">
    <div ref="host" class="knowledge-tldraw-canvas__host" />
  </section>
</template>

<style scoped lang="scss">
.knowledge-tldraw-canvas,
.knowledge-tldraw-canvas__host {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

:deep(.knowledge-tldraw-app) {
  position: relative;
  width: 100%;
  height: 100%;
}

:deep(.knowledge-tldraw-app),
:deep(.knowledge-tldraw-app .tl-container) {
  --tl-color-background: var(--background-color, var(--ui-surface-base)) !important;
  --tl-color-low: var(--ui-surface-panel-muted) !important;
  --tl-color-low-border: var(--ui-border-subtle) !important;
  --tl-color-panel: var(--ui-surface-panel) !important;
  --tl-color-panel-contrast: var(--ui-border-subtle) !important;
  --tl-color-panel-overlay: var(--ui-surface-glass-strong) !important;
  --tl-color-text: var(--ui-text-primary) !important;
  --tl-color-text-0: var(--ui-text-primary) !important;
  --tl-color-text-1: var(--ui-text-primary) !important;
  --tl-color-text-3: var(--ui-text-muted) !important;
  --tl-color-text-disabled: var(--ui-text-muted) !important;
  background-color: var(--background-color, var(--ui-surface-base));
  color: var(--ui-text-primary);
  color-scheme: light dark;
}

:deep(.knowledge-tldraw-app .tl-background) {
  background-color: var(--background-color, var(--ui-surface-base)) !important;
}

:deep(.knowledge-tldraw-app .tlui-offline-indicator) {
  display: none !important;
}

:deep(.knowledge-tldraw-scrollbar) {
  display: block;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  --gt-scrollbar-size: 6px;
  --gt-scrollbar-thumb: color-mix(in srgb, var(--ui-text-muted) 56%, transparent);
  --gt-scrollbar-track: transparent;
}

:deep(.knowledge-tldraw-scrollbar)::part(content) {
  box-sizing: border-box;
  min-width: 100%;
  min-height: 100%;
}

:deep(.knowledge-tldraw-scrollbar--groups)::part(content) {
  padding: 0 7px 8px;
}

:deep(.knowledge-tldraw-scrollbar--section)::part(content) {
  padding: 0 12px 10px;
}

:deep(.knowledge-tldraw-app--left-open) {
  --knowledge-tldraw-left-inset: 224px;
}

:deep(.knowledge-tldraw-app--left-collapsed) {
  --knowledge-tldraw-left-inset: 35px;
}

:deep(.knowledge-tldraw-app .tlui-layout__top__left) {
  margin-inline-start: var(--knowledge-tldraw-left-inset, 0px);
  transition: margin-inline-start 0.22s ease;
}

:deep(.knowledge-tldraw-app .tlui-navigation-panel) {
  inset-inline-start: var(--knowledge-tldraw-left-inset, 0px);
  transition: inset-inline-start 0.22s ease;
}

:deep(.knowledge-tldraw-sidebar) {
  position: absolute;
  z-index: 10;
  top: 0;
  bottom: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--ui-border-subtle);
  background: color-mix(in srgb, var(--ui-surface-panel, #fff) 94%, transparent);
  pointer-events: all;
  backdrop-filter: var(--ui-acrylic-filter);
  -webkit-backdrop-filter: var(--ui-acrylic-filter);
  transition:
    width 0.22s ease,
    box-shadow 0.22s ease,
    opacity 0.18s ease;
}

:deep(.knowledge-tldraw-sidebar--left) {
  left: 0;
  width: 224px;
  border-left: 0;
  border-radius: 0 var(--ui-radius-md, 10px) var(--ui-radius-md, 10px) 0;
  box-shadow: 8px 0 24px rgb(15 23 42 / 10%);
}

:deep(.knowledge-tldraw-sidebar--collapsed) {
  width: 35px;
  border-radius: 0 var(--ui-radius-md, 10px) var(--ui-radius-md, 10px) 0;
  box-shadow: 2px 0 10px rgb(15 23 42 / 6%);
}

:deep(.knowledge-tldraw-sidebar__content) {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 223px;
  min-height: 0;
  opacity: 1;
  transition: opacity 0.14s ease;
}

:deep(.knowledge-tldraw-sidebar__content--collapsed) {
  opacity: 0;
  pointer-events: none;
}

:deep(.knowledge-tldraw-dock-toggle) {
  position: absolute;
  z-index: 3;
  box-sizing: border-box;
  display: inline-flex;
  width: 28px;
  height: 28px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: var(--ui-radius-xs, 6px);
  background: transparent;
  color: var(--ui-icon-button-text);
  cursor: pointer;
  box-shadow: none;
  backdrop-filter: var(--ui-acrylic-filter);
  -webkit-backdrop-filter: var(--ui-acrylic-filter);
  transform: none;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    left 0.22s ease,
    right 0.22s ease;
}

:deep(.knowledge-tldraw-dock-toggle)::part(base) {
  display: flex;
  width: 100%;
  height: 100%;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin: 0;
  gap: 0;
  line-height: 0;
}

:deep(.knowledge-tldraw-dock-toggle)::part(icon) {
  display: inline-flex;
  width: 16px;
  height: 16px;
  align-items: center;
  justify-content: center;
  line-height: 0;
}

:deep(.knowledge-tldraw-dock-toggle__icon) {
  display: block;
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  pointer-events: none;
}

:deep(.knowledge-tldraw-dock-toggle:hover:not([disabled])) {
  background: var(--ui-icon-button-hover-bg);
  color: var(--ui-icon-button-hover-text);
  box-shadow: none;
  transform: none;
}

:deep(.knowledge-tldraw-dock-toggle:active:not([disabled])) {
  background: color-mix(in srgb, var(--ui-primary-color) 20%, transparent);
  color: var(--ui-icon-button-hover-text);
  box-shadow: none;
  transform: none;
}

:deep(.knowledge-tldraw-dock-toggle)::part(base):focus-visible {
  box-shadow: inset 0 0 0 var(--ui-focus-ring-width) var(--ui-focus-ring-color);
  outline: none;
}

:deep(.knowledge-tldraw-dock-toggle--left) {
  top: 5px;
  right: 6px;
}

:deep(.knowledge-tldraw-dock-toggle--right) {
  top: 6px;
  left: 6px;
}

:deep(.knowledge-tldraw-sidebar--collapsed .knowledge-tldraw-dock-toggle--left) {
  right: 3px;
}

:deep(.knowledge-tldraw-style-dock--collapsed .knowledge-tldraw-dock-toggle--right) {
  left: 3px;
}

:deep(.knowledge-tldraw-style-dock) {
  position: absolute;
  z-index: 11;
  top: 0;
  right: 0;
  bottom: 0;
  box-sizing: border-box;
  display: flex;
  width: 248px;
  flex-direction: column;
  overflow: hidden;
  border-left: 1px solid var(--ui-border-subtle);
  background: color-mix(in srgb, var(--ui-surface-panel, #fff) 96%, transparent);
  box-shadow: -8px 0 24px rgb(15 23 42 / 10%);
  pointer-events: all;
  backdrop-filter: var(--ui-acrylic-filter);
  -webkit-backdrop-filter: var(--ui-acrylic-filter);
  transition:
    width 0.22s ease,
    box-shadow 0.22s ease,
    opacity 0.18s ease;
}

:deep(.knowledge-tldraw-style-dock--collapsed) {
  width: 35px;
  box-shadow: -2px 0 10px rgb(15 23 42 / 6%);
}

:deep(.knowledge-tldraw-style-dock__content) {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  width: 247px;
  margin-top: 40px;
  opacity: 1;
  transition: opacity 0.14s ease;
}

:deep(.knowledge-tldraw-style-dock__content--collapsed) {
  opacity: 0;
  pointer-events: none;
}

:deep(.knowledge-tldraw-font-size) {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
}

:deep(.knowledge-tldraw-font-size input) {
  width: 5em;
  min-width: 0;
  padding: 4px 6px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-xs);
  background: var(--ui-input-bg);
  color: inherit;
  font: inherit;
  pointer-events: auto;
}

:deep(.tl-frame-label),
:deep(.tl-frame-name-input) {
  font-size: var(--knowledge-content-font-size, 12px) !important;
}

:deep(.knowledge-tldraw-style-dock__native) {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  min-height: 0;
  flex: 1 1 auto;
  overflow: hidden;
}

:deep(.knowledge-tldraw-style-dock__native .tlui-style-panel__wrapper) {
  width: fit-content;
  max-width: 100%;
  height: auto;
  max-height: none;
  margin: 0 auto;
  border-radius: 0;
  box-shadow: none;
}

:deep(.knowledge-tldraw-style-dock__native .tlui-style-panel) {
  width: min(100%, 180px);
  max-width: 100%;
  margin: 0 auto;
}

:deep(.knowledge-tldraw-layout-dock) {
  display: flex;
  min-height: 0;
  flex: 0 0 30%;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--ui-border-subtle);
}

:deep(.knowledge-tldraw-custom-style-dock) {
  display: flex;
  min-height: 0;
  flex: 0 0 50%;
  flex-direction: column;
  overflow: hidden;
  padding: 10px 0 0;
  border-top: 1px solid var(--ui-border-subtle);
}

:deep(.knowledge-tldraw-custom-style-scrollbar) {
  display: block;
  width: 100%;
  min-width: 0;
  min-height: 0;
  flex: 1 1 0;
  overflow: hidden;
}

:deep(.knowledge-tldraw-custom-style-scrollbar)::part(content) {
  box-sizing: border-box;
  min-width: 100%;
  min-height: 100%;
  padding: 0 12px 10px;
}

:deep(.knowledge-tldraw-custom-style-list) {
  display: grid;
  gap: 14px;
  min-width: 0;
  padding-top: 2px;
}

:deep(.knowledge-tldraw-custom-style-row) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  color: var(--ui-text-secondary);
  font-size: 12px;
}

:deep(.knowledge-tldraw-custom-style-row__label) {
  display: block;
  color: var(--ui-text-secondary);
  font-size: 12px;
  font-weight: 650;
  line-height: 1.35;
}

:deep(.knowledge-tldraw-custom-style-row__picker) {
  display: block;
  min-width: 0;
}

:deep(.knowledge-tldraw-color-picker) {
  display: block;
  width: 100%;
  min-width: 0;
}

:deep(.knowledge-tldraw-color-picker)::part(swatches) {
  gap: 5px;
}

:deep(.knowledge-tldraw-color-picker)::part(swatch) {
  width: 20px;
  height: 20px;
}

:deep(.knowledge-tldraw-color-picker)::part(custom) {
  grid-template-columns: auto minmax(0, 1fr) auto auto;
}

:deep(.knowledge-tldraw-snap-guides) {
  position: absolute;
  z-index: 9;
  inset: 0;
  pointer-events: none;
}

:deep(.knowledge-tldraw-snap-guide) {
  position: absolute;
  background: #2f80ed;
  box-shadow: 0 0 0 1px rgb(47 128 237 / 15%);
}

:deep(.knowledge-tldraw-snap-guide--x) {
  width: 1px;
}

:deep(.knowledge-tldraw-snap-guide--y) {
  height: 1px;
}

:deep(.knowledge-tldraw-sidebar__title) {
  flex: 0 0 auto;
  padding: 11px 13px 8px;
  color: var(--ui-text-primary);
  font-size: 12px;
  font-weight: 700;
}

:deep(.knowledge-tldraw-sidebar--left .knowledge-tldraw-sidebar__title) {
  box-sizing: border-box;
  display: flex;
  min-height: 38px;
  align-items: center;
  padding: 0 40px 0 13px;
}

:deep(.knowledge-tldraw-sidebar__hint) {
  flex: 0 0 auto;
  padding: 0 13px 9px;
  color: var(--ui-text-muted);
  font-size: 10px;
}

:deep(.knowledge-tldraw-sidebar__groups) {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  flex-direction: column;
  overflow: hidden;
  padding: 0;
}

:deep(.knowledge-tldraw-layout-actions) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  min-height: 0;
  padding: 0 12px 10px;
}

:deep(.knowledge-tldraw-tool-group) {
  overflow: hidden;
  border-top: 1px solid color-mix(in srgb, var(--ui-border-subtle) 70%, transparent);
}

:deep(.knowledge-tldraw-tool-group:first-child) {
  border-top: 0;
}

:deep(.knowledge-tldraw-tool-group__header) {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  min-height: 34px;
  padding: 0 6px;
  border: 0;
  background: transparent;
  color: var(--ui-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  text-align: left;
}

:deep(.knowledge-tldraw-tool-group__header[draggable='true']) {
  cursor: grab;
}

:deep(.knowledge-tldraw-tool-group__header[draggable='true']:active) {
  cursor: grabbing;
}

:deep(.knowledge-tldraw-tool-group__drag-handle) {
  display: inline-flex;
  width: 16px;
  flex: 0 0 16px;
  align-items: center;
  justify-content: center;
  margin-right: 2px;
  color: var(--ui-text-muted);
  font-size: 12px;
  letter-spacing: 0;
  line-height: 1;
  opacity: 0.72;
}

:deep(.knowledge-tldraw-tool-group__drag-handle svg) {
  display: block;
  flex: 0 0 auto;
}

:deep(.knowledge-tldraw-tool-group--dragging) {
  opacity: 0.56;
}

:deep(.knowledge-tldraw-tool-group--dragging .knowledge-tldraw-tool-group__header) {
  border-radius: var(--ui-radius-xs, 4px);
  background: color-mix(in srgb, var(--ui-primary-color) 10%, transparent);
}

:deep(.knowledge-tldraw-tool-group__header:hover),
:deep(.knowledge-tldraw-tool-group__header:focus-visible) {
  color: var(--ui-action-ink, var(--ui-text-primary));
  outline: none;
}

:deep(.knowledge-tldraw-tool-group__items) {
  display: grid;
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
    grid-template-rows 0.2s ease,
    opacity 0.16s ease;
}

:deep(.knowledge-tldraw-tool-group__items--closed) {
  grid-template-rows: 0fr;
  opacity: 0;
  pointer-events: none;
}

:deep(.knowledge-tldraw-tool-group__items > div) {
  min-height: 0;
  overflow: hidden;
}

:deep(.knowledge-tldraw-tool-group__items-inner) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  overflow: hidden;
  padding: 0 2px 9px;
}

:deep(.knowledge-tldraw-tool),
:deep(.knowledge-tldraw-layout-action) {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 5px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-xs, 4px);
  background: var(--ui-surface-panel-muted, #f7fafe);
  color: var(--ui-text-primary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  text-align: left;
}

:deep(.knowledge-tldraw-tool) {
  min-width: 0;
  min-height: 72px;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  padding: 6px 4px 5px;
  text-align: center;
}

:deep(.knowledge-tldraw-tool:hover),
:deep(.knowledge-tldraw-tool:focus-visible),
:deep(.knowledge-tldraw-layout-action:hover:not(:disabled)),
:deep(.knowledge-tldraw-layout-action:focus-visible:not(:disabled)) {
  border-color: var(--ui-primary-color);
  background: color-mix(
    in srgb,
    var(--ui-primary-color) 9%,
    var(--ui-surface-panel-muted, #f7fafe)
  );
  outline: none;
}

:deep(.knowledge-tldraw-layout-action__glyph) {
  display: inline-grid;
  width: 20px;
  height: 20px;
  flex: 0 0 20px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--ui-primary-color) 32%, var(--ui-border-subtle));
  border-radius: 5px;
  background: color-mix(in srgb, var(--ui-primary-color) 8%, var(--ui-surface-panel));
  color: var(--ui-text-secondary);
}

:deep(.knowledge-tldraw-layout-action__svg),
:deep(.knowledge-tldraw-tool-group__chevron) {
  display: block;
  flex-shrink: 0;
}

:deep(.knowledge-tldraw-tool__preview) {
  position: relative;
  display: grid;
  width: 46px;
  height: 40px;
  flex: 0 0 40px;
  place-items: center;
  color: var(--ui-text-primary);
}

:deep(.knowledge-tldraw-tool__svg) {
  display: block;
  width: 38px;
  height: 32px;
  overflow: visible;
}

:deep(.knowledge-tldraw-tool:hover .knowledge-tldraw-tool__preview) {
  color: var(--ui-primary-color);
}

:deep(.knowledge-tldraw-tool__label) {
  display: block;
  width: 100%;
  overflow: hidden;
  color: var(--ui-text-secondary);
  font-size: 10px;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.knowledge-tldraw-svg__tint) {
  fill: color-mix(in srgb, var(--ui-primary-color) 16%, var(--ui-surface-panel));
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}

:deep(.knowledge-tldraw-svg__panel) {
  fill: var(--ui-surface-panel);
  stroke: currentColor;
  stroke-width: 1.55;
  stroke-linecap: round;
  stroke-linejoin: round;
}

:deep(.knowledge-tldraw-svg__detail),
:deep(.knowledge-tldraw-svg__stroke) {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}

:deep(.knowledge-tldraw-svg__solid) {
  fill: currentColor;
  stroke: none;
}

:deep(.knowledge-tldraw-svg__solid-soft) {
  fill: color-mix(in srgb, currentColor 52%, transparent);
  stroke: none;
}

:deep(.knowledge-tldraw-layout-actions) {
  display: grid;
  gap: 4px;
}

:deep(.knowledge-tldraw-layout-action:disabled) {
  cursor: not-allowed;
  opacity: 0.45;
}

:deep(.knowledge-tldraw-shape) {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 0;
  border: 1px solid var(--ui-border-subtle);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-surface-panel, #fff) 96%, var(--ui-primary-color) 4%);
  color: var(--ui-text-primary);
  pointer-events: all;
  user-select: none;
  box-shadow: 0 10px 26px rgb(15 23 42 / 10%);
}

:deep(.knowledge-tldraw-shape__header) {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
  padding: 9px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--ui-border-subtle) 72%, transparent);
  background: color-mix(in srgb, var(--ui-surface-panel-muted, #f7fafe) 82%, transparent);
}

:deep(.knowledge-tldraw-shape__header-main) {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

:deep(.knowledge-tldraw-shape__eyebrow) {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-text-primary);
  font-size: var(--knowledge-content-font-size, 12px);
  font-weight: 700;
  letter-spacing: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.knowledge-tldraw-shape__title-input) {
  box-sizing: border-box;
  width: min(180px, 100%);
  min-width: 0;
  padding: 3px 5px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--ui-text-primary);
  font: 700 12px/1.3 var(--ui-font-family, system-ui, sans-serif);
  outline: none;
}

:deep(.knowledge-tldraw-shape__title-input:hover),
:deep(.knowledge-tldraw-shape__title-input:focus) {
  border-color: color-mix(in srgb, var(--ui-primary-color) 42%, var(--ui-border-subtle));
  background: var(--ui-surface-panel);
}

:deep(.knowledge-tldraw-shape__meta) {
  overflow: hidden;
  color: var(--ui-text-muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.knowledge-tldraw-shape__language-select) {
  max-width: 150px;
  min-width: 108px;
  padding: 3px 7px;
  border: 1px solid color-mix(in srgb, var(--ui-primary-color) 30%, var(--ui-border-subtle));
  border-radius: 6px;
  background: var(--ui-surface-panel, #fff);
  color: var(--ui-action-ink, var(--ui-text-secondary));
  font-family: var(--app-code-font-family, ui-monospace, monospace);
  font-size: 10px;
  cursor: pointer;
}

:deep(.knowledge-tldraw-shape__action) {
  flex: 0 0 auto;
  min-height: 26px;
  padding: 0 9px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: 6px;
  background: var(--ui-surface-panel, #fff);
  color: var(--ui-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
}

:deep(.knowledge-tldraw-shape__action:hover),
:deep(.knowledge-tldraw-shape__action:focus-visible) {
  border-color: var(--ui-primary-color);
  color: var(--ui-action-ink, var(--ui-text-primary));
  outline: none;
}

:deep(.knowledge-tldraw-shape__action--primary) {
  border-color: color-mix(in srgb, var(--ui-primary-color) 42%, var(--ui-border-subtle));
  background: color-mix(in srgb, var(--ui-primary-color) 15%, var(--ui-surface-panel));
  color: var(--ui-action-ink, var(--ui-text-primary));
}

:deep(.knowledge-tldraw-shape__editor) {
  box-sizing: border-box;
  display: block;
  flex: 0 0 auto;
  width: 100%;
  min-height: 100%;
  padding: 13px 14px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ui-text-primary);
  cursor: text;
  font: var(--knowledge-content-font-size, 13px)/1.65 var(--ui-font-family, system-ui, sans-serif);
  resize: none;
  overflow: hidden;
  user-select: text;
  pointer-events: all;
}

:deep(.knowledge-tldraw-shape__editor:focus) {
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--ui-primary-color) 34%, transparent);
}

:deep(.knowledge-tldraw-code-editor) {
  flex: 1 1 0;
  width: 100%;
  min-height: 0;
  overflow: visible;
  background: color-mix(in srgb, var(--ui-surface-base, #f7fbff) 76%, transparent);
  color: var(--ui-text-primary);
  font-family: var(--app-code-font-family, ui-monospace, SFMono-Regular, Consolas, monospace);
  font-size: var(--knowledge-content-font-size, 12px);
  line-height: 1.65;
  pointer-events: all;
  user-select: text;
}

:deep(.knowledge-tldraw-code-editor .cm-editor) {
  min-height: 100%;
  background: transparent;
  color: var(--ui-text-primary);
  font: inherit;
}

:deep(.knowledge-tldraw-code-editor .cm-editor.cm-focused) {
  outline: 2px solid color-mix(in srgb, var(--ui-primary-color) 34%, transparent);
  outline-offset: -2px;
}

:deep(.knowledge-tldraw-code-editor .cm-scroller) {
  overflow: visible;
  font-family: inherit;
  line-height: inherit;
}

:deep(.knowledge-tldraw-code-editor .cm-gutters) {
  border: 0;
  background: color-mix(in srgb, var(--ui-surface-panel-muted, #f7fafe) 78%, transparent);
  color: var(--ui-text-muted);
}

:deep(.knowledge-tldraw-code-editor .cm-activeLine),
:deep(.knowledge-tldraw-code-editor .cm-activeLineGutter) {
  background: color-mix(in srgb, var(--ui-primary-color) 8%, transparent);
}

:deep(.knowledge-tldraw-shape pre) {
  margin: 0;
  overflow: auto;
  white-space: pre-wrap;
}

:deep(.knowledge-tldraw-shape--code) {
  background: color-mix(in srgb, var(--ui-surface-base, #f7fbff) 92%, var(--ui-primary-color) 8%);
  font-family: var(--app-code-font-family, monospace);
}

:deep(.knowledge-tldraw-markdown-preview) {
  flex: 1 1 0;
  min-height: 0;
  overflow: visible;
  padding: 13px 15px;
  color: var(--ui-text-primary);
  cursor: text;
  font-size: var(--knowledge-content-font-size, 12px);
  line-height: 1.65;
  pointer-events: all;
  user-select: text;
}

:deep(.knowledge-tldraw-markdown-preview h1),
:deep(.knowledge-tldraw-markdown-preview h2),
:deep(.knowledge-tldraw-markdown-preview h3) {
  margin: 0 0 8px;
  color: var(--ui-text-primary);
  line-height: 1.3;
}

:deep(.knowledge-tldraw-markdown-preview p),
:deep(.knowledge-tldraw-markdown-preview ul),
:deep(.knowledge-tldraw-markdown-preview ol),
:deep(.knowledge-tldraw-markdown-preview blockquote) {
  margin: 0 0 9px;
}

:deep(.knowledge-tldraw-markdown-preview code) {
  padding: 2px 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--ui-primary-color) 10%, var(--ui-surface-panel));
  font-family: var(--app-code-font-family, ui-monospace, monospace);
  font-size: 0.92em;
}

:deep(.knowledge-tldraw-markdown-preview pre) {
  margin: 0 0 9px;
  padding: 9px 10px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: 7px;
  background: var(--ui-surface-base, #f7fbff);
  font-family: var(--app-code-font-family, ui-monospace, monospace);
}

:deep(.knowledge-tldraw-markdown-preview blockquote) {
  padding-left: 10px;
  border-left: 3px solid var(--ui-primary-color);
  color: var(--ui-text-secondary);
}

:deep(.knowledge-tldraw-code-output) {
  flex: 0 0 auto;
  max-height: 82px;
  overflow: auto;
  padding: 8px 12px 10px;
  border-top: 1px solid var(--ui-border-subtle);
  background: color-mix(in srgb, var(--ui-surface-panel-muted, #f7fafe) 88%, transparent);
}

:deep(.knowledge-tldraw-code-output__label) {
  display: block;
  margin-bottom: 4px;
  color: var(--ui-text-muted);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

:deep(.knowledge-tldraw-code-output pre) {
  color: var(--ui-text-secondary);
  font-family: var(--app-code-font-family, ui-monospace, monospace);
  font-size: 11px;
  line-height: 1.45;
}

:deep(.knowledge-tldraw-code-output--error pre) {
  color: var(--ui-danger-color, #b42318);
}

:deep(.knowledge-tldraw-shape--flowchart),
:deep(.knowledge-tldraw-shape--diagram) {
  --knowledge-shape-color: #2563eb;
  --knowledge-shape-background-color: #2563eb;
  --knowledge-shape-label-color: #1f2937;
  --knowledge-shape-fill: color-mix(in srgb, #2563eb 14%, var(--ui-surface-panel));
  --knowledge-shape-dash: solid;
  --knowledge-shape-dash-array: none;
  --knowledge-shape-width: 2px;
}

:deep(.knowledge-tldraw-shape--flowchart) {
  position: relative;
  display: grid;
  place-items: center;
  overflow: visible;
  padding: 10px 14px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  text-align: center;
}

:deep(.knowledge-tldraw-shape--diagram) {
  position: relative;
  display: flex;
  align-items: stretch;
  justify-content: center;
  overflow: visible;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  text-align: center;
  box-shadow: none;
}

:deep(.knowledge-tldraw-shape--reference) {
  padding: 12px 14px;
  gap: 6px;
  justify-content: center;
  background: var(--knowledge-shape-fill, color-mix(in srgb, #2563eb 14%, var(--ui-surface-panel)));
}

:deep(.knowledge-tldraw-diagram-inner) {
  position: relative;
  box-sizing: border-box;
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  align-items: center;
  justify-content: center;
}

:deep(.knowledge-tldraw-diagram-surface),
:deep(.knowledge-tldraw-flowchart-border) {
  position: absolute;
  inset: 0;
  z-index: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}

:deep(.knowledge-tldraw-flowchart-border polygon),
:deep(.knowledge-tldraw-svg__surface) {
  fill: color-mix(
    in srgb,
    var(--knowledge-shape-background-color, #2563eb) 14%,
    var(--ui-surface-panel)
  );
  stroke: var(--knowledge-shape-color, #2563eb);
  stroke-dasharray: var(--knowledge-shape-dash-array, none);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: var(--knowledge-shape-width, 2px);
  vector-effect: non-scaling-stroke;
}

:deep(.knowledge-tldraw-svg__surface-cap) {
  fill: color-mix(
    in srgb,
    var(--knowledge-shape-background-color, #2563eb) 22%,
    var(--ui-surface-panel)
  );
  stroke: var(--knowledge-shape-color, #2563eb);
  stroke-dasharray: var(--knowledge-shape-dash-array, none);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: var(--knowledge-shape-width, 2px);
  vector-effect: non-scaling-stroke;
}

:deep(.knowledge-tldraw-svg__surface-flap) {
  fill: color-mix(
    in srgb,
    var(--knowledge-shape-background-color, #2563eb) 30%,
    var(--ui-surface-panel-muted, #f1f5f9)
  );
  stroke: var(--knowledge-shape-color, #2563eb);
  stroke-dasharray: var(--knowledge-shape-dash-array, none);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: var(--knowledge-shape-width, 2px);
  vector-effect: non-scaling-stroke;
}

:deep(.knowledge-tldraw-svg__seam) {
  fill: none;
  stroke: color-mix(in srgb, var(--knowledge-shape-color, #2563eb) 62%, transparent);
  stroke-dasharray: var(--knowledge-shape-dash-array, none);
  stroke-linecap: round;
  stroke-width: max(1.25px, calc(var(--knowledge-shape-width, 2px) * 0.72));
  vector-effect: non-scaling-stroke;
}

:deep(.knowledge-tldraw-svg__halo) {
  fill: color-mix(in srgb, var(--knowledge-shape-color, #2563eb) 14%, transparent);
  stroke: none;
}

:deep(.knowledge-tldraw-shape--diagram .knowledge-tldraw-svg__stroke),
:deep(.knowledge-tldraw-shape--flowchart .knowledge-tldraw-svg__stroke) {
  fill: none;
  stroke: var(--knowledge-shape-color, #2563eb);
  stroke-dasharray: var(--knowledge-shape-dash-array, none);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: var(--knowledge-shape-width, 2px);
  vector-effect: non-scaling-stroke;
}

:deep(.knowledge-tldraw-shape--diagram .knowledge-tldraw-svg__solid) {
  fill: var(--knowledge-shape-color, #2563eb);
}

:deep(.knowledge-tldraw-shape--diagram .knowledge-tldraw-svg__solid-soft) {
  fill: color-mix(in srgb, var(--knowledge-shape-color, #2563eb) 52%, transparent);
}

:deep(.knowledge-tldraw-shape[data-fill='none'] .knowledge-tldraw-flowchart-border polygon),
:deep(.knowledge-tldraw-shape[data-fill='none'] .knowledge-tldraw-svg__surface),
:deep(.knowledge-tldraw-shape[data-fill='none'] .knowledge-tldraw-svg__surface-cap),
:deep(.knowledge-tldraw-shape[data-fill='none'] .knowledge-tldraw-svg__surface-flap) {
  fill: transparent;
}

:deep(.knowledge-tldraw-shape[data-fill='solid'] .knowledge-tldraw-flowchart-border polygon),
:deep(.knowledge-tldraw-shape[data-fill='fill'] .knowledge-tldraw-flowchart-border polygon),
:deep(.knowledge-tldraw-shape[data-fill='solid'] .knowledge-tldraw-svg__surface),
:deep(.knowledge-tldraw-shape[data-fill='fill'] .knowledge-tldraw-svg__surface) {
  fill: color-mix(
    in srgb,
    var(--knowledge-shape-background-color, #2563eb) 28%,
    var(--ui-surface-panel)
  );
}

:deep(.knowledge-tldraw-shape[data-fill='solid'] .knowledge-tldraw-svg__surface-cap),
:deep(.knowledge-tldraw-shape[data-fill='fill'] .knowledge-tldraw-svg__surface-cap) {
  fill: color-mix(
    in srgb,
    var(--knowledge-shape-background-color, #2563eb) 36%,
    var(--ui-surface-panel)
  );
}

:deep(.knowledge-tldraw-shape[data-fill='pattern'] .knowledge-tldraw-flowchart-border polygon),
:deep(.knowledge-tldraw-shape[data-fill='lined-fill'] .knowledge-tldraw-flowchart-border polygon),
:deep(.knowledge-tldraw-shape[data-fill='pattern'] .knowledge-tldraw-svg__surface),
:deep(.knowledge-tldraw-shape[data-fill='lined-fill'] .knowledge-tldraw-svg__surface) {
  fill: color-mix(
    in srgb,
    var(--knowledge-shape-background-color, #2563eb) 22%,
    var(--ui-surface-panel)
  );
}

:deep(.knowledge-tldraw-shape[data-dash='none'] .knowledge-tldraw-flowchart-border polygon),
:deep(.knowledge-tldraw-shape[data-dash='none'] .knowledge-tldraw-svg__surface),
:deep(.knowledge-tldraw-shape[data-dash='none'] .knowledge-tldraw-svg__surface-cap),
:deep(.knowledge-tldraw-shape[data-dash='none'] .knowledge-tldraw-svg__surface-flap),
:deep(.knowledge-tldraw-shape[data-dash='none'] .knowledge-tldraw-svg__seam) {
  stroke: transparent;
  stroke-width: 0;
}

:deep(.knowledge-tldraw-diagram-body) {
  position: relative;
  z-index: 1;
  box-sizing: border-box;
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px 14px;
}

:deep(.knowledge-tldraw-network-glyph) {
  display: block;
  width: clamp(30px, 44%, 46px);
  height: auto;
  max-height: 54%;
  flex: 0 0 auto;
  color: var(--knowledge-shape-color, #2563eb);
  pointer-events: none;
}

:deep(.knowledge-tldraw-network-glyph .knowledge-tldraw-svg__tint) {
  fill: color-mix(
    in srgb,
    var(--knowledge-shape-background-color, #2563eb) 24%,
    var(--ui-surface-panel)
  );
}

:deep(.knowledge-tldraw-actor-svg) {
  display: block;
  width: clamp(36px, 56%, 64px);
  height: auto;
  max-height: calc(100% - 28px);
  flex: 1 1 auto;
  color: var(--knowledge-shape-color, #2563eb);
  pointer-events: none;
}

:deep(.knowledge-tldraw-shape--flowchart .knowledge-tldraw-flowchart-label),
:deep(.knowledge-tldraw-shape--diagram .knowledge-tldraw-diagram-label),
:deep(.knowledge-tldraw-shape--diagram .knowledge-tldraw-diagram-detail) {
  color: var(--knowledge-shape-label-color, var(--ui-text-primary));
}

:global(.dark)
  :deep(.knowledge-tldraw-shape[data-label-color='black'] .knowledge-tldraw-flowchart-label),
:global(.dark)
  :deep(.knowledge-tldraw-shape[data-label-color='black'] .knowledge-tldraw-diagram-label),
:global(.dark)
  :deep(.knowledge-tldraw-shape[data-label-color='black'] .knowledge-tldraw-diagram-detail),
:global(.dark)
  :deep(.knowledge-tldraw-shape[data-label-color='black'] .knowledge-tldraw-uml-stereotype) {
  color: var(--ui-text-primary);
}

:deep(.knowledge-tldraw-diagram-label) {
  position: relative;
  z-index: 1;
  max-width: 100%;
  overflow-wrap: anywhere;
  color: var(--ui-text-primary);
  font-size: var(--knowledge-content-font-size, 13px);
  font-weight: 600;
  line-height: 1.3;
  pointer-events: none;
}

:deep(.knowledge-tldraw-diagram-label--caption) {
  position: absolute;
  top: calc(100% + 4px);
  left: 50%;
  width: max-content;
  max-width: 160px;
  padding: 2px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--ui-surface-panel) 88%, transparent);
  font-size: var(--knowledge-content-font-size, 11px);
  transform: translateX(-50%);
}

:deep(.knowledge-tldraw-uml-box) {
  position: relative;
  z-index: 1;
  box-sizing: border-box;
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  padding: 2px 0;
  text-align: left;
}

:deep(.knowledge-tldraw-uml-box__header) {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 8px 12px 7px;
  text-align: center;
}

:deep(.knowledge-tldraw-uml-stereotype) {
  color: color-mix(
    in srgb,
    var(--knowledge-shape-label-color, var(--ui-text-secondary)) 76%,
    transparent
  );
  font-family: var(--app-code-font-family, ui-monospace, monospace);
  font-size: var(--knowledge-content-font-size, 10px);
  font-weight: 600;
  line-height: 1.2;
  pointer-events: none;
}

:deep(.knowledge-tldraw-uml-box__section) {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 3px;
  overflow: auto;
  padding: 6px 12px;
}

:deep(.knowledge-tldraw-diagram-divider) {
  width: calc(100% - 3px);
  height: max(1px, calc(var(--knowledge-shape-width, 2px) * 0.75));
  flex: 0 0 auto;
  align-self: center;
  background: color-mix(in srgb, var(--knowledge-shape-color, #2563eb) 72%, transparent);
}

:deep(.knowledge-tldraw-diagram-detail) {
  align-self: stretch;
  overflow-wrap: anywhere;
  color: var(--ui-text-secondary);
  font-family: var(--app-code-font-family, ui-monospace, monospace);
  font-size: var(--knowledge-content-font-size, 11px);
  line-height: 1.4;
  text-align: left;
  pointer-events: none;
}

:deep(.knowledge-tldraw-diagram-detail--muted) {
  opacity: 0.48;
  font-style: italic;
}

:deep(.knowledge-tldraw-uml-input),
:deep(.knowledge-tldraw-uml-textarea) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding: 3px 6px;
  border: 1px solid color-mix(in srgb, var(--ui-primary-color) 65%, var(--ui-border-subtle));
  border-radius: 4px;
  background: color-mix(in srgb, var(--ui-surface-panel, #fff) 94%, transparent);
  color: var(--ui-text-primary);
  outline: none;
  pointer-events: all;
  user-select: text;
}

:deep(.knowledge-tldraw-uml-input--title) {
  font: 600 13px/1.3 var(--ui-font-family, system-ui, sans-serif);
  text-align: center;
}

:deep(.knowledge-tldraw-uml-textarea) {
  flex: 1 1 auto;
  min-height: 36px;
  font: 11px/1.4 var(--app-code-font-family, ui-monospace, monospace);
  resize: none;
}

:deep(.knowledge-tldraw-uml-input:focus),
:deep(.knowledge-tldraw-uml-textarea:focus) {
  border-color: var(--ui-primary-color);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-primary-color) 22%, transparent);
}

:deep(.knowledge-tldraw-shape--uml-class),
:deep(.knowledge-tldraw-shape--uml-interface),
:deep(.knowledge-tldraw-shape--uml-abstract-class),
:deep(.knowledge-tldraw-shape--uml-enum) {
  align-items: stretch;
  justify-content: flex-start;
  text-align: left;
}

:deep(.knowledge-tldraw-shape--uml-abstract-class .knowledge-tldraw-diagram-label) {
  font-style: italic;
}

:deep(.knowledge-tldraw-shape--uml-package .knowledge-tldraw-diagram-body) {
  padding-top: 26px;
}

:deep(.knowledge-tldraw-shape--uml-note .knowledge-tldraw-diagram-body) {
  align-items: flex-start;
  justify-content: flex-start;
  padding: 12px 20px 12px 14px;
  text-align: left;
}

:deep(.knowledge-tldraw-shape--uml-note .knowledge-tldraw-diagram-label) {
  white-space: pre-wrap;
  text-align: left;
  font-weight: 500;
}

:deep(.knowledge-tldraw-shape--uml-component .knowledge-tldraw-diagram-body) {
  padding-right: 32px;
}

:deep(.knowledge-tldraw-shape--uml-node .knowledge-tldraw-diagram-body) {
  padding: 24px 24px 10px 10px;
}

:deep(.knowledge-tldraw-shape--uml-actor .knowledge-tldraw-diagram-body) {
  justify-content: space-between;
  padding: 6px 6px 4px;
}

:deep(.knowledge-tldraw-shape--cylinder .knowledge-tldraw-diagram-body),
:deep(.knowledge-tldraw-shape--network-database .knowledge-tldraw-diagram-body) {
  padding-top: 26px;
}

:deep(.knowledge-tldraw-shape--network-cloud .knowledge-tldraw-diagram-body),
:deep(.knowledge-tldraw-shape--network-internet .knowledge-tldraw-diagram-body) {
  padding: 18px 22px 14px;
}

:deep(.knowledge-tldraw-flowchart-label) {
  position: relative;
  z-index: 1;
  max-width: 84%;
  overflow-wrap: anywhere;
  color: var(--ui-text-primary);
  font-size: var(--knowledge-content-font-size, 14px);
  font-weight: 600;
  line-height: 1.3;
  pointer-events: none;
  user-select: none;
}

:deep(.knowledge-tldraw-flowchart-label--editing) {
  box-sizing: border-box;
  width: min(88%, 220px);
  max-width: 92%;
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb, var(--ui-primary-color) 68%, var(--ui-border-subtle));
  border-radius: 5px;
  background: color-mix(in srgb, var(--ui-surface-panel, #fff) 96%, transparent);
  color: var(--ui-text-primary) !important;
  cursor: text;
  font: 600 13px/1.35 var(--ui-font-family, system-ui, sans-serif);
  text-align: center;
  outline: none;
  box-shadow: 0 2px 8px rgb(15 23 42 / 10%);
  pointer-events: all;
  user-select: text;
}

:deep(.knowledge-tldraw-flowchart-label--multiline) {
  width: 100%;
  max-width: 100%;
  height: 100%;
  min-height: 56px;
  font-weight: 500;
  text-align: left;
  resize: none;
}

:deep(.knowledge-tldraw-flowchart-label--floating) {
  position: absolute;
  top: calc(100% + 4px);
  left: 50%;
  width: 120px;
  max-width: none;
  font-size: 11px;
  transform: translateX(-50%);
}

:deep(.knowledge-tldraw-shape--decision) {
  overflow: visible;
  border: 0;
  background: transparent;
  clip-path: none;
  box-shadow: none;
}

:deep(.knowledge-tldraw-shape--input-output) {
  overflow: visible;
  border: 0;
  background: transparent !important;
  box-shadow: none !important;
  clip-path: none;
}

:deep(.knowledge-tldraw-shape--document .knowledge-tldraw-flowchart-label) {
  padding-bottom: 6px;
}

:deep(.knowledge-tldraw-shape--database .knowledge-tldraw-flowchart-label) {
  padding-top: 14px;
}

:deep(.knowledge-tldraw-shape--subprocess .knowledge-tldraw-flowchart-label) {
  max-width: 72%;
}

:deep(.knowledge-tldraw-rich-text-editor) {
  flex: 1 1 0;
  min-height: 0;
  overflow: visible;
  padding: 12px 14px;
  color: var(--ui-text-primary);
  overflow-wrap: anywhere;
}

:deep(.knowledge-tldraw-rich-text-editor--editing) {
  cursor: text;
  user-select: text;
}

:deep(.knowledge-tldraw-rich-text-placeholder) {
  color: var(--ui-text-muted);
  font-size: var(--knowledge-content-font-size, 12px);
  pointer-events: none;
}

:deep(.knowledge-tldraw-rich-text-editor .tiptap) {
  min-height: 100%;
  outline: none;
  white-space: pre-wrap;
  font-size: var(--knowledge-content-font-size, 13px);
  line-height: 1.65;
}

:deep(.knowledge-tldraw-rich-text-editor .tiptap > :first-child) {
  margin-top: 0;
}

:deep(.knowledge-tldraw-rich-text-editor .tiptap h1),
:deep(.knowledge-tldraw-rich-text-editor .tiptap h2),
:deep(.knowledge-tldraw-rich-text-editor .tiptap h3) {
  line-height: 1.3;
}

:deep(.knowledge-tldraw-rich-text-editor .tiptap ul),
:deep(.knowledge-tldraw-rich-text-editor .tiptap ol) {
  padding-left: 22px;
}

:deep(.knowledge-tldraw-rich-text-editor .tiptap blockquote) {
  margin-left: 0;
  padding-left: 10px;
  border-left: 3px solid var(--ui-primary-color);
  color: var(--ui-text-secondary);
}

:deep(.knowledge-tldraw-rich-text-editor .tiptap code) {
  padding: 2px 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--ui-primary-color) 10%, var(--ui-surface-panel));
  font-family: var(--app-code-font-family, ui-monospace, monospace);
}

:deep(.knowledge-tldraw-rich-text-editor .tiptap pre) {
  overflow: auto;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--ui-surface-panel-muted);
  font-family: var(--app-code-font-family, ui-monospace, monospace);
}

:deep(.knowledge-tldraw-rich-text-dock) {
  display: flex;
  min-height: 0;
  flex: 0 0 28%;
  flex-direction: column;
  overflow: hidden;
  padding: 0;
  border-top: 1px solid var(--ui-border-subtle);
}

:deep(.knowledge-tldraw-rich-text-dock--inactive) {
  display: none;
}

:deep(.knowledge-tldraw-rich-text-dock__controls input) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: 5px;
  background: var(--ui-input-bg, var(--ui-surface-panel));
  color: var(--ui-text-primary);
  font: inherit;
  font-size: 11px;
}

:deep(.knowledge-tldraw-rich-text-dock__controls) {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 0 12px;
}

:deep(.knowledge-tldraw-rich-text-dock__controls button) {
  min-width: 28px;
  min-height: 26px;
  padding: 0 6px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: 5px;
  background: var(--ui-surface-panel-muted);
  color: var(--ui-text-secondary);
  cursor: pointer;
  font: 600 11px/1 var(--ui-font-family, system-ui, sans-serif);
}

:deep(.knowledge-tldraw-rich-text-dock__controls button:hover),
:deep(.knowledge-tldraw-rich-text-dock__controls button.is-active) {
  border-color: var(--ui-primary-color);
  background: color-mix(in srgb, var(--ui-primary-color) 12%, var(--ui-surface-panel));
  color: var(--ui-primary-color);
}

:deep(.knowledge-tldraw-content-scrollbar) {
  display: block;
  flex: 1 1 0;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

:deep(.knowledge-tldraw-content-scrollbar--markdown)::part(content) {
  box-sizing: border-box;
  display: flex;
  height: 100%;
  min-width: 100%;
  min-height: 100%;
  flex-direction: column;
}

@container style(--gt-motion-preference: reduce) {
  :deep(.knowledge-tldraw-app .tlui-layout__top__left),
  :deep(.knowledge-tldraw-app .tlui-navigation-panel),
  :deep(.knowledge-tldraw-sidebar),
  :deep(.knowledge-tldraw-style-dock),
  :deep(.knowledge-tldraw-sidebar__content),
  :deep(.knowledge-tldraw-style-dock__content),
  :deep(.knowledge-tldraw-dock-toggle),
  :deep(.knowledge-tldraw-tool-group__items) {
    transition: none;
  }
}
</style>
