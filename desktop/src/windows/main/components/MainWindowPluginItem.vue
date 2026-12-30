<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  isMainWindowIcon,
  mainWindowTree,
  type MainWindowEvent,
  type PluginExtensionItem,
} from '@guyantools/plugin-sdk';
import { remoteWidgetDom } from '../widgets/home/remote_widget_dom';
import { useInAppNotificationStore } from '../stores/in_app_notification_store';
import UiButton from './ui/UiButton.vue';
import UiIconButton from './ui/UiIconButton.vue';
import IconRenderer from './ui/IconRenderer.vue';
import { mainWindowPluginPositionStyle } from './main_window_plugin_position';

const props = defineProps<{ item: PluginExtensionItem; fallbackIndex?: number }>();
const surface = ref<HTMLElement>();
const busy = ref(false);
const failed = ref(false);
const notifications = useInAppNotificationStore();
const positionStyle = computed(() =>
  mainWindowPluginPositionStyle(props.item.position, props.fallbackIndex)
);
let dom: ReturnType<typeof remoteWidgetDom> | undefined;
let generation = 0;
let queued: MainWindowEvent | undefined;

function clear() {
  generation++;
  queued = undefined;
  busy.value = false;
  failed.value = false;
  dom?.dispose();
  dom = undefined;
}

async function invoke(event?: MainWindowEvent) {
  if (busy.value) {
    if (event && event.name !== 'click') queued = event;
    return;
  }
  const { pluginId, id, title, pluginName, content } = props.item;
  const current = generation;
  busy.value = true;
  try {
    const response = await window.pluginHostApi!.executeExtension(
      pluginId,
      id,
      'main.floating',
      {},
      event
    );
    if (current !== generation || !content || !response) return;
    dom?.render(mainWindowTree(response, mainWindowTree(content)));
  } catch {
    if (current !== generation) return;
    notifications.notify({
      tone: 'error',
      title: pluginName,
      message: '无法执行“' + title + '”，请检查插件状态和权限。',
      dedupeKey: 'plugin-extension:' + pluginId + ':' + id,
    });
  } finally {
    if (current === generation) {
      busy.value = false;
      const next = queued;
      queued = undefined;
      if (next) void invoke(next);
    }
  }
}

watch(
  [surface, () => props.item],
  () => {
    clear();
    const el = surface.value;
    const content = props.item.content;
    const api = window.pluginHostApi;
    if (!el || !content || !api) return;
    try {
      const tree = mainWindowTree(content);
      const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
      dom = remoteWidgetDom(shadow, api, 'main-window', ({ name, nodeId, bindingId, value }) => {
        if (name === 'click' || name === 'input' || name === 'change')
          void invoke({ name, nodeId, bindingId, value });
      });
      dom.render(tree);
      dom.state(true, true);
    } catch {
      clear();
      failed.value = true;
    }
  },
  { flush: 'post' }
);
onBeforeUnmount(clear);
</script>

<template>
  <div
    class="main-window-plugin"
    :style="positionStyle"
    :data-plugin-id="item.pluginId"
    :data-extension-id="item.id"
    :aria-busy="busy"
    @click.stop
  >
    <div
      v-if="item.content"
      v-show="!failed"
      ref="surface"
      class="main-window-plugin__content"
      role="group"
      :aria-label="item.pluginName + ' · ' + item.title"
    />
    <UiIconButton
      v-else-if="isMainWindowIcon(item.icon)"
      class="main-window-plugin__launcher"
      variant="secondary"
      size="lg"
      shape="circle"
      :title="item.title"
      :aria-label="item.pluginName + ' · ' + item.title"
      :disabled="busy"
      @click="invoke()"
    >
      <IconRenderer :icon="'iconify:lucide:' + item.icon" :size="18" />
    </UiIconButton>
    <UiButton
      v-else
      variant="secondary"
      :disabled="busy"
      :title="item.pluginName + ' · ' + item.title"
      @click="invoke()"
      >{{ item.title }}</UiButton
    >
  </div>
</template>

<style lang="scss" scoped>
.main-window-plugin {
  position: absolute;
  flex: none;
  max-width: 100%;
  pointer-events: auto;
  border-radius: var(--ui-radius-lg);
  box-shadow: var(--ui-shadow-popover, var(--ui-shadow-lg));
  color: var(--ui-text-primary);
}
.main-window-plugin__launcher {
  display: inline-flex;
  width: 40px;
  height: 40px;
  min-height: 40px;

  &::part(base) {
    width: 100%;
    height: 100%;
    min-height: 0;
    padding: 0;
  }
}
.main-window-plugin__content {
  contain: content;
  isolation: isolate;
  max-width: min(320px, calc(100vw - 56px));
  max-height: min(240px, 40vh);
  overflow: auto;
  padding: 10px 12px;
  background: var(--ui-surface-panel);
  border: 1px solid var(--ui-border-subtle);
  border-radius: inherit;
  font-size: var(--ui-font-size-sm);
}
</style>
