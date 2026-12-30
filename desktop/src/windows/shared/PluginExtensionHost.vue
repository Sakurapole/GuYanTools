<script setup lang="ts">
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type {
  PluginExtensionItem,
  PluginExtensionLocation,
  PluginExtensionContext,
} from '@guyantools/plugin-sdk';

const props = defineProps<{
  location: PluginExtensionLocation;
  context?: PluginExtensionContext;
}>();
const emit = defineEmits<{ invoked: []; panel: [open: boolean] }>();
const actions = shallowRef<PluginExtensionItem[]>([]);
const duplicateTitles = computed(() => {
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const { title } of actions.value) {
    if (seen.has(title)) duplicate.add(title);
    seen.add(title);
  }
  return duplicate;
});
const busy = ref(false);
const failed = ref(false);
const open = ref(false);
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const compact = computed(() => props.location === 'tray' || props.location === 'notification');
let generation = 0;
let active = false;
let unsubscribe: (() => void) | undefined;

function onEscape(event: KeyboardEvent) {
  if (!open.value) return;
  event.stopPropagation();
  showPanel(false);
}

function showPanel(value: boolean) {
  if (open.value === value) return;
  open.value = value;
  emit('panel', value);
  void nextTick(() => {
    if (value) panel.value?.querySelector('button')?.focus();
    else trigger.value?.focus();
  });
}

// Keep raw Vue proxies out of the Electron structured-clone boundary.
function metadata(): PluginExtensionContext {
  const { resource, selection } = props.context ?? {};
  return {
    ...(resource && {
      resource: { origin: resource.origin, kind: resource.kind, extension: resource.extension },
    }),
    ...(selection && { selection: { count: selection.count, hasText: selection.hasText } }),
  };
}

async function refresh() {
  if (!active) return;
  const current = ++generation;
  busy.value = false;
  failed.value = false;
  showPanel(false);
  actions.value = [];
  try {
    const items = await window.pluginHostApi?.listExtensions?.(props.location, metadata());
    if (current === generation && Array.isArray(items)) actions.value = items;
  } catch {
    /* The host can disappear while windows are closing. */
  }
}
function activate() {
  if (active) return;
  active = true;
  const api = window.pluginHostApi;
  const subscribe = api?.onContributionsChanged;
  unsubscribe = subscribe?.(refresh);
  void refresh();
}
function deactivate() {
  active = false;
  generation++;
  unsubscribe?.();
  unsubscribe = undefined;
  actions.value = [];
  showPanel(false);
}
onMounted(activate);
onActivated(activate);
onDeactivated(deactivate);
onBeforeUnmount(deactivate);
watch(() => JSON.stringify([props.location, metadata()]), refresh);

function actionLabel(item: PluginExtensionItem) {
  return item.pluginName + ' · ' + item.title;
}
async function run(item: PluginExtensionItem) {
  if (busy.value || !actions.value.includes(item)) return;
  const current = generation;
  failed.value = false;
  busy.value = true;
  try {
    const api = window.pluginHostApi;
    if (!api?.executeExtension) throw new Error();
    await api.executeExtension(item.pluginId, item.id, props.location, metadata());
    if (current === generation) {
      showPanel(false);
      emit('invoked');
    }
  } catch {
    if (current === generation) failed.value = true;
  } finally {
    if (current === generation) busy.value = false;
  }
}
</script>

<template>
  <slot v-if="location === 'main.floating'" :items="actions" />
  <div
    v-else-if="actions.length"
    class="plugin-extensions"
    :data-location="location"
    role="group"
    aria-label="插件操作"
    @click.stop
  >
    <button
      v-if="compact"
      ref="trigger"
      type="button"
      class="plugin-extensions__trigger"
      title="插件操作"
      aria-label="插件操作"
      :aria-expanded="open"
      @click="showPanel(!open)"
    >
      •••
    </button>
    <Teleport to="body" :disabled="!compact">
      <div
        v-if="!compact || open"
        ref="panel"
        class="plugin-extensions__items"
        :class="{ compact }"
        :data-location="location"
        @keydown.esc="onEscape"
        @click.stop
      >
        <button
          v-if="compact"
          class="plugin-extensions__back"
          type="button"
          @click="showPanel(false)"
        >
          ‹ 返回
        </button>
        <button
          v-for="item in actions"
          :key="JSON.stringify([item.pluginId, item.id])"
          class="plugin-extensions__action"
          type="button"
          :aria-disabled="busy"
          :title="actionLabel(item)"
          :aria-label="actionLabel(item)"
          @click="run(item)"
        >
          {{ duplicateTitles.has(item.title) ? actionLabel(item) : item.title }}
        </button>
        <span v-if="failed" role="alert">操作失败</span>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.plugin-extensions,
.plugin-extensions__items {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  min-height: 0;
  color: var(--ui-text-primary, inherit);
  -webkit-app-region: no-drag;
}
.plugin-extensions__items {
  overflow: auto;
  scrollbar-width: thin;
}
.plugin-extensions button,
.plugin-extensions__items button {
  flex: none;
  min-width: 0;
  max-width: 13em;
  padding: 4px 8px;
  border: 0;
  border-radius: var(--ui-radius-sm, 5px);
  font: inherit;
  font-size: var(--ui-font-size-xs, 12px);
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.plugin-extensions button:is(:hover, :focus-visible),
.plugin-extensions__items button:is(:hover, :focus-visible) {
  background: var(--ui-surface-hover, color-mix(in srgb, currentColor 10%, transparent));
}
button:focus-visible {
  outline: 2px solid var(--ui-accent, currentColor);
  outline-offset: -2px;
}
button[aria-disabled='true'] {
  opacity: 0.55;
  cursor: progress;
}
[role='alert'] {
  font-size: 12px;
  white-space: nowrap;
  color: var(--ui-danger, #cf4343);
}
.plugin-extensions[data-location='home'] {
  flex: none;
  padding: 4px 12px;
  border-bottom: 1px solid var(--ui-border-subtle);
}
.plugin-extensions[data-location='quick-launch'] {
  flex: 0 1 auto;
  max-width: 34%;
  color: inherit;
}
.plugin-extensions[data-location='toolbar'] {
  max-width: min(22vw, 320px);
}
.plugin-extensions[data-location='statusbar'] {
  flex: none;
  justify-content: flex-end;
  border-top: 1px solid var(--ui-border-subtle);
  padding: 0 8px;
  background: var(--ui-surface-panel);
}
.plugin-extensions[data-location^='sidebar.'] {
  flex: none;
  width: clamp(54px, 8vw, 108px);
  padding: 6px 3px;
  align-items: stretch;
  background: var(--ui-surface-panel);
}
.plugin-extensions__items[data-location^='sidebar.'] {
  flex-direction: column;
  width: 100%;
}
.plugin-extensions__items[data-location^='sidebar.'] button {
  width: 100%;
}
.plugin-extensions[data-location='settings'] {
  margin-block: 4px;
}
.plugin-extensions[data-location='tray'] {
  margin-left: auto;
}
.plugin-extensions[data-location='notification'] {
  position: absolute;
  right: 8px;
  top: 36px;
  z-index: 10;
  color: var(--notification-close-text);
}
.plugin-extensions .plugin-extensions__trigger {
  width: 26px;
  padding-inline: 0;
}
/* These two auxiliary windows are themselves small popups. Use the available viewport. */
.plugin-extensions__items.compact {
  position: fixed;
  inset: 6px;
  z-index: 10000;
  padding: 4px;
  flex-direction: column;
  align-items: stretch;
  background: var(--ui-menu-bg, Canvas);
  backdrop-filter: var(--ui-acrylic-filter, none);
  color: var(--ui-text-primary, CanvasText);
  border-radius: 8px;
  box-shadow: 0 1px 8px #0002;
}
.plugin-extensions__items.compact button {
  max-width: 100%;
  text-align: start;
}
</style>
