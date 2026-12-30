<script lang="ts" setup>
import { computed } from 'vue';
import type { WidgetRenderItem } from './widget_size';
import type { GridItem, WidgetSpan } from '../../types/grid';
import BuiltinDateWidget from './renderers/BuiltinDateWidget.vue';
import BuiltinPomodoroWidget from './renderers/BuiltinPomodoroWidget.vue';
import BuiltinTodoWidget from './renderers/BuiltinTodoWidget.vue';
import BuiltinWeatherWidget from './renderers/BuiltinWeatherWidget.vue';
import ConnectionLayoutWidget from './renderers/ConnectionLayoutWidget.vue';
import FtpProfileGroupWidget from './renderers/FtpProfileGroupWidget.vue';
import FtpProfileWidget from './renderers/FtpProfileWidget.vue';
import TerminalProfileGroupWidget from './renderers/TerminalProfileGroupWidget.vue';
import TerminalProfileWidget from './renderers/TerminalProfileWidget.vue';
import WebViewKeepAliveWidget from './renderers/WebViewKeepAliveWidget.vue';
import RunningPluginsWidget from './renderers/RunningPluginsWidget.vue';
import PluginWidget from './renderers/PluginWidget.vue';
import ShortcutWidget from './renderers/ShortcutWidget.vue';
import BuiltinMusicWidget from './renderers/BuiltinMusicWidget.vue';
import BuiltinMusicQueueWidget from './renderers/BuiltinMusicQueueWidget.vue';

const emit = defineEmits<{ open: []; menu: [event: MouseEvent] }>();
const props = withDefaults(
  defineProps<{
    item: GridItem;
    interactive?: boolean;
    focusSize?: WidgetSpan;
    wall?: boolean;
    openable?: boolean;
  }>(),
  {
    interactive: true,
  }
);

const renderItem = computed<WidgetRenderItem>(() => {
  if (!props.wall || props.item.sourceType === 'plugin') return props.item;
  return {
    ...props.item,
    ...props.focusSize,
    wall: true,
    focused: Boolean(props.focusSize),
    openable: props.openable,
  };
});

const rendererComponent = computed(() => {
  if (props.item.widgetType === 'plugin') return PluginWidget;
  if (props.item.widgetType === 'music') return BuiltinMusicWidget;
  if (props.item.widgetType === 'music_queue') return BuiltinMusicQueueWidget;
  if (props.item.widgetType === 'pomodoro') return BuiltinPomodoroWidget;
  if (props.item.widgetType === 'date') return BuiltinDateWidget;
  if (props.item.widgetType === 'weather') return BuiltinWeatherWidget;
  if (props.item.widgetType === 'todo') return BuiltinTodoWidget;
  if (props.item.widgetType === 'ftp_profile_group') return FtpProfileGroupWidget;
  if (props.item.widgetType === 'ftp_profile') return FtpProfileWidget;
  if (props.item.widgetType === 'terminal_profile_group') return TerminalProfileGroupWidget;
  if (props.item.widgetType === 'terminal_profile') return TerminalProfileWidget;
  if (props.item.widgetType === 'connection_layout') return ConnectionLayoutWidget;
  if (props.item.widgetType === 'webview_keepalive') return WebViewKeepAliveWidget;
  if (props.item.widgetType === 'running_plugins') return RunningPluginsWidget;
  return ShortcutWidget;
});
</script>

<template>
  <component
    :is="rendererComponent"
    :item="renderItem"
    :interactive="props.interactive"
    @open="emit('open')"
    @menu="emit('menu', $event)"
  />
</template>
