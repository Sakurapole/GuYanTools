<script lang="ts" setup>
import { computed } from 'vue';
import { isWidgetControl } from './widgetPointer';
import type { GridItem, WidgetSpan } from '../../types/grid';
import { useContextMenu, type ContextMenuItem } from '../../composables/useContextMenu';
import HomeWidgetRenderer from '../../widgets/home/HomeWidgetRenderer.vue';
import UiScrollbar from '../ui/UiScrollbar.vue';
import OpenIcon from '../svgs/icons/OpenIcon.vue';
import EditIcon from '../svgs/icons/EditIcon.vue';
import DeleteIcon from '../svgs/icons/DeleteIcon.vue';
import { findPluginWidget, usePluginWidgets } from '../../widgets/home/plugin_widgets';
import { getHomeWidgetDefinition, getWidgetFocusSize } from '../../widgets/home/registry';
import { buildBackgroundTextVars } from '../../utils/backgroundTextColor';
import { useAppConfigStore } from '../../stores/app_config_store';
import { resolveThemeBackground } from '@/contracts/background';

const props = defineProps<{
  item: GridItem;
  isDragging: boolean;
  preview?: boolean;
  wall?: boolean;
  focusSize?: WidgetSpan;
  style: Record<string, string | number>;
}>();

const emit = defineEmits<{
  pointerdown: [event: PointerEvent];
  pointermove: [event: PointerEvent];
  pointerup: [event: PointerEvent];
  pointercancel: [event: PointerEvent];
  pointerleave: [event: PointerEvent];
  open: [item: GridItem];
  select: [item: GridItem];
  delete: [item: GridItem];
  edit: [item: GridItem];
}>();

const contextMenu = useContextMenu();
const appConfigStore = useAppConfigStore();

const expandable = computed(() =>
  Boolean(props.wall && !props.preview && getWidgetFocusSize(props.item))
);

function handleSelect(event: MouseEvent) {
  if (!props.wall || event.detail > 1 || isWidgetControl(event)) return;
  emit('select', props.item);
}

function handleKey(event: KeyboardEvent) {
  if (!props.wall || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  if (event.repeat) return;
  if (event.key === 'Enter' && hasOpenAction.value) emit('open', props.item);
  else if (expandable.value) emit('select', props.item);
}

const itemClass = computed(() => ({
  'grid-item': true,
  'grid-item--wall': props.wall || props.preview,
  'grid-item--focused': Boolean(props.focusSize),
  'is-dragging': props.isDragging,
  'grid-item--shortcut': props.item.widgetType === 'shortcut',
  'grid-item--builtin': props.item.sourceType === 'builtin' && props.item.widgetType !== 'shortcut',
  'grid-item--featured': props.item.colSpan >= 2 || props.item.rowSpan >= 2,
  'grid-item--hero': props.item.colSpan >= 4 || props.item.rowSpan >= 3,
  'grid-item--with-image':
    Boolean(activeItemBackground.value.image) || Boolean(activeItemBackground.value.video),
}));

const usesInternalScroll = computed(() =>
  ['webview_keepalive', 'running_plugins', 'music', 'music_queue'].includes(props.item.widgetType)
);
const pluginWidgets = usePluginWidgets();
// Keep live timers, weather and playback mounted during movement. Inert content
// blocks input without switching these renderers into their creation preview.
const rendererInteractive = computed(
  () => !props.preview && (!props.isDragging || (props.wall && props.item.sourceType === 'builtin'))
);
const staticPreview = computed(() => {
  if (!props.preview || props.item.widgetType !== 'plugin') return false;
  const render = findPluginWidget(pluginWidgets.value, props.item.widgetConfig)?.contribution
    .render;
  return render === 'remote' || render === 'custom';
});
const hasOpenAction = computed(() => {
  if (props.item.widgetType === 'plugin') {
    const contribution = findPluginWidget(
      pluginWidgets.value,
      props.item.widgetConfig
    )?.contribution;
    return Boolean(contribution?.pageId || contribution?.windowId);
  }
  const definition = getHomeWidgetDefinition(props.item.widgetType);
  const action = props.item.action;

  if (!definition.allowAction || !action || action.type === 'none') {
    return false;
  }

  if (action.type === 'external_app' || action.type === 'internal_route') {
    return Boolean(action.target);
  }

  if (action.type === 'open_webpage') {
    return Boolean(action.url);
  }

  if (action.type === 'plugin_page') {
    return Boolean(action.pluginId && action.pageId);
  }

  if (action.type === 'plugin_command') {
    return Boolean(action.pluginId && action.commandId);
  }

  return false;
});

const activeItemBackground = computed(() =>
  resolveThemeBackground(
    {
      type: props.item.backgroundVideo ? 'video' : props.item.backgroundImage ? 'image' : 'color',
      color: props.item.color,
      image: props.item.backgroundImage,
      video: props.item.backgroundVideo,
      backgroundStyle: props.item.backgroundStyle,
    },
    appConfigStore.config.appearance.theme
  )
);
const backgroundSize = computed(
  () => activeItemBackground.value.backgroundStyle?.backgroundSize || 'cover'
);
const backgroundPosition = computed(
  () => activeItemBackground.value.backgroundStyle?.backgroundPosition || 'center'
);
const backgroundRepeat = computed(
  () => activeItemBackground.value.backgroundStyle?.backgroundRepeat || 'no-repeat'
);
const backgroundOpacity = computed(() => {
  const val = activeItemBackground.value.backgroundStyle?.opacity;
  return val != null && Number.isFinite(val) ? val : 1;
});

const itemStyle = computed(() => ({
  ...props.style,
  ...buildBackgroundTextVars(activeItemBackground.value.backgroundStyle?.textColor, {
    aliases: {
      primary: ['--widget-text-primary', '--ui-text-primary'],
      secondary: ['--widget-text-secondary', '--ui-text-secondary'],
      muted: ['--widget-text-muted', '--ui-text-muted'],
      subtle: ['--widget-text-subtle', '--ui-text-subtle'],
    },
  }),
}));

function toObjectFit(backgroundSizeValue: string): 'contain' | 'cover' | 'fill' | 'none' {
  switch (backgroundSizeValue) {
    case 'contain':
      return 'contain';
    case '100% 100%':
      return 'fill';
    case 'auto':
      return 'none';
    default:
      return 'cover';
  }
}

const useImgTag = computed(() => {
  return (
    Boolean(activeItemBackground.value.image) &&
    !activeItemBackground.value.video &&
    backgroundRepeat.value === 'no-repeat'
  );
});

const backgroundLayerStyle = computed(() => {
  const style: Record<string, string> = {
    background: activeItemBackground.value.color || 'transparent',
  };

  if (activeItemBackground.value.image && !useImgTag.value) {
    style.backgroundImage = `url(${activeItemBackground.value.image})`;
    style.backgroundSize = backgroundSize.value;
    style.backgroundPosition = backgroundPosition.value;
    style.backgroundRepeat = backgroundRepeat.value;
  }

  if (backgroundOpacity.value < 1) {
    style.opacity = String(backgroundOpacity.value);
  }

  return style;
});

const backgroundImageStyle = computed(() => ({
  objectFit: toObjectFit(backgroundSize.value),
  objectPosition: backgroundPosition.value,
}));

const backgroundMemoKey = computed(() =>
  [
    activeItemBackground.value.color || '',
    activeItemBackground.value.image || '',
    activeItemBackground.value.video || '',
    backgroundSize.value,
    backgroundPosition.value,
    backgroundRepeat.value,
    String(backgroundOpacity.value),
  ].join('::')
);

function handleContextMenu(event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();

  const menuItems: ContextMenuItem[] = [];

  if (hasOpenAction.value) {
    menuItems.push({
      id: `open-${props.item.id}`,
      label: '打开',
      icon: OpenIcon,
      action: () => {
        emit('open', props.item);
      },
    });
  }

  menuItems.push(
    {
      id: `edit-${props.item.id}`,
      label: '编辑组件',
      icon: EditIcon,
      divided: hasOpenAction.value,
      action: () => {
        emit('edit', props.item);
      },
    },
    {
      id: `delete-${props.item.id}`,
      label: '删除',
      icon: DeleteIcon,
      danger: true,
      divided: true,
      action: () => {
        emit('delete', props.item);
      },
    }
  );

  const { id: instanceId, widgetType, widgetConfig } = props.item;
  const element = event.currentTarget as HTMLElement;
  const config =
    widgetConfig && 'pluginId' in widgetConfig && 'widgetId' in widgetConfig
      ? widgetConfig
      : undefined;
  const widget =
    widgetType === 'plugin' &&
    typeof config?.pluginId === 'string' &&
    typeof config?.widgetId === 'string'
      ? { pluginId: config.pluginId, widgetId: config.widgetId, instanceId }
      : { widgetId: widgetType, instanceId };
  const trigger = event.type === 'click' ? element.getBoundingClientRect() : undefined;
  contextMenu.open(trigger?.left ?? event.clientX, trigger?.bottom ?? event.clientY, menuItems, {
    metadata: { widget },
    isCurrent: () =>
      element.isConnected &&
      props.item.id === instanceId &&
      props.item.widgetType === widgetType &&
      props.item.widgetConfig === widgetConfig &&
      (widgetType !== 'plugin' ||
        (!!widget.pluginId &&
          config?.pluginId === widget.pluginId &&
          config.widgetId === widget.widgetId)),
  });
}
</script>

<template>
  <div
    :class="itemClass"
    :style="itemStyle"
    :data-widget-id="wall ? item.id : undefined"
    :data-widget-route="
      item.widgetType === 'music' || item.widgetType === 'music_queue'
        ? '/music'
        : item.action?.type === 'internal_route'
          ? item.action.target
          : undefined
    "
    :tabindex="wall && (expandable || hasOpenAction) ? 0 : undefined"
    :aria-label="wall ? item.label : undefined"
    :aria-expanded="expandable ? Boolean(focusSize) : undefined"
    @keydown.self="handleKey"
    @click="handleSelect"
    @pointerdown="emit('pointerdown', $event)"
    @pointermove="emit('pointermove', $event)"
    @pointerup="emit('pointerup', $event)"
    @pointercancel="emit('pointercancel', $event)"
    @pointerleave="emit('pointerleave', $event)"
    @contextmenu="handleContextMenu"
    @dblclick="!isWidgetControl($event) && emit('open', props.item)"
  >
    <div
      v-if="item.widgetType !== 'music'"
      class="grid-item__background"
      v-memo="[backgroundMemoKey]"
      :style="backgroundLayerStyle"
    >
      <img
        v-if="useImgTag"
        class="grid-item__background-image"
        :src="activeItemBackground.image"
        alt=""
        :style="backgroundImageStyle"
        decoding="async"
        draggable="false"
      />
      <video
        v-if="activeItemBackground.video"
        class="grid-item__background-video"
        :src="activeItemBackground.video"
        autoplay
        loop
        muted
        playsinline
        :style="backgroundImageStyle"
      />
    </div>

    <div class="grid-item__content" :inert="isDragging">
      <div v-if="staticPreview" class="grid-item__static-preview">
        <strong>{{ item.label }}</strong>
        <span>创建后加载插件内容</span>
      </div>
      <UiScrollbar
        v-else-if="
          props.item.sourceType === 'builtin' &&
          props.item.widgetType !== 'shortcut' &&
          !usesInternalScroll
        "
        class="grid-item__scrollbar"
        :x="true"
        :y="true"
        :show-on-hover="true"
        :size="5"
        thumb-color="rgba(255, 255, 255, 0.36)"
        thumb-hover-color="rgba(255, 255, 255, 0.62)"
        track-color="rgba(255, 255, 255, 0.12)"
      >
        <HomeWidgetRenderer
          :item="props.item"
          :wall="wall || preview"
          :focus-size="focusSize"
          :openable="hasOpenAction"
          :interactive="rendererInteractive"
          @open="emit('open', props.item)"
          @menu="handleContextMenu"
        />
      </UiScrollbar>
      <HomeWidgetRenderer
        v-else
        :item="props.item"
        :wall="wall || preview"
        :focus-size="focusSize"
        :openable="hasOpenAction"
        :interactive="rendererInteractive"
        @open="emit('open', props.item)"
        @menu="handleContextMenu"
      />
    </div>

    <!-- Cards with a primary click action can request a separate focus button. -->
    <button
      v-if="expandable && getHomeWidgetDefinition(item.widgetType).focusButton"
      class="grid-item__focus-toggle"
      type="button"
      :aria-label="(focusSize ? '收起' : '放大') + item.label + '卡片'"
      :title="(focusSize ? '收起' : '放大') + item.label + '卡片'"
      @click.stop="emit('select', item)"
      @dblclick.stop
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path
          :d="
            focusSize
              ? 'M9 3v6H3m12 12v-6h6M3 9l6-6m6 18 6-6'
              : 'M4 10V4h6m10 10v6h-6M4 4l6 6m10 10-6-6'
          "
        />
      </svg>
    </button>
  </div>
</template>

<style lang="scss" scoped>
.grid-item {
  position: absolute;
  border-radius: var(--ui-layout-card-radius, var(--ui-radius-sm));
  cursor: pointer;
  user-select: none;
  overflow: hidden;
  border: var(--ui-border-width-thin) solid var(--widget-border-color);
  box-shadow: var(--ui-shadow-md);
  isolation: isolate;
  contain: layout paint;
  backface-visibility: hidden;
  transition:
    transform 0.22s ease,
    border-color 0.22s ease,
    box-shadow 0.22s ease,
    cursor 0s;

  &:hover:not(.is-dragging) {
    border-color: var(--widget-border-hover-color);
    box-shadow: var(--ui-shadow-lg);
  }

  &.grid-item--shortcut:hover:not(.is-dragging) {
    transform: translateY(-3px);
    box-shadow: var(--ui-shadow-xl);
  }

  &.is-dragging {
    cursor: grabbing;
    border-color: var(--widget-border-hover-color);
    box-shadow: var(--ui-shadow-xl);
  }
}

.grid-item--wall {
  box-sizing: border-box;
  border: none;
  border-radius: var(--ui-card-board-radius);
  touch-action: none;
  box-shadow: none;
  transition:
    transform var(--gt-motion-normal, 240ms) cubic-bezier(0.22, 1, 0.36, 1),
    width var(--gt-motion-normal, 240ms) cubic-bezier(0.22, 1, 0.36, 1),
    height var(--gt-motion-normal, 240ms) cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow var(--gt-motion-normal, 240ms) ease;

  &:hover:not(.is-dragging),
  &.grid-item--shortcut:hover:not(.is-dragging) {
    box-shadow: var(--ui-shadow-sm);
  }

  &.grid-item--focused,
  &:focus-visible {
    outline: 2px solid var(--ui-button-primary-bg);
    outline-offset: 0;
    box-shadow: var(--ui-shadow-md);
  }

  &.is-dragging {
    z-index: 3;
    transition: none;
    cursor: grabbing;
    box-shadow: var(--ui-shadow-xl);
  }
}

.grid-item__focus-toggle {
  position: absolute;
  z-index: 3;
  top: 6px;
  left: 6px;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: var(--ui-menu-bg);
  color: var(--ui-text-primary);
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--gt-motion-fast, 140ms) ease;
}

.grid-item:hover .grid-item__focus-toggle,
.grid-item:focus-within .grid-item__focus-toggle {
  opacity: 1;
}

@container style(--gt-motion-preference: reduce) {
  .grid-item--wall,
  .grid-item__focus-toggle {
    transition: none;
  }
}

.grid-item__content {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 100%;
  overflow: hidden;
  color: var(--widget-text-primary, inherit);
}

.grid-item__static-preview {
  display: grid;
  justify-items: center;
  align-content: center;
  height: 100%;
  gap: 6px;
  font-size: 13px;
  overflow-wrap: anywhere;
  color: var(--widget-text-primary, var(--ui-text-inverse));
}

.grid-item--wall .grid-item__scrollbar::part(content) {
  height: 100%;
}

.grid-item__scrollbar {
  width: 100%;
  height: 100%;
}

.grid-item__background {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
  contain: paint;
  transform: translateZ(0);
  backface-visibility: hidden;
}

.grid-item__background-image {
  width: 100%;
  height: 100%;
  display: block;
  transform: translateZ(0);
  backface-visibility: hidden;
}

.grid-item__background-video {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
  transform: translateZ(0);
  backface-visibility: hidden;
}
</style>
