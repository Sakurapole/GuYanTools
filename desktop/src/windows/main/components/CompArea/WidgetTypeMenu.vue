<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import type { HomeWidgetType } from '../../types/grid';
import { getHomeWidgetDefinition } from '../../widgets/home/registry';
import { usePluginWidgets, type HomePluginWidget } from '../../widgets/home/plugin_widgets';
import UiButton from '../ui/UiButton.vue';

const props = defineProps<{
  widgetType: HomeWidgetType;
  pluginWidget?: HomePluginWidget;
}>();
const open = defineModel<boolean>('open', { required: true });
const emit = defineEmits<{ select: [type: HomeWidgetType, plugin?: HomePluginWidget] }>();
const anchor = ref<HTMLElement>();
const x = ref(0);
const y = ref(0);
const plugins = usePluginWidgets();

const categories = [
  { title: '日常工具', types: ['pomodoro', 'date', 'weather', 'todo', 'music', 'music_queue'] },
  {
    title: '终端与传输',
    types: [
      'terminal_profile',
      'terminal_profile_group',
      'ftp_profile',
      'ftp_profile_group',
      'connection_layout',
    ],
  },
  { title: '网页与快捷方式', types: ['webview_keepalive', 'shortcut'] },
  { title: '系统监控', types: ['running_plugins'] },
] satisfies { title: string; types: HomeWidgetType[] }[];
const groups = categories.map(({ title, types }) => ({
  title,
  items: types.map(getHomeWidgetDefinition),
}));
const pluginGroups = computed(() => {
  const groups = new Map<string, HomePluginWidget[]>();
  for (const widget of plugins.value ?? []) {
    const group = groups.get(widget.pluginId) ?? [];
    group.push(widget);
    groups.set(widget.pluginId, group);
  }
  return Array.from(groups, ([id, items]) => ({ id, name: items[0].pluginName, items }));
});
const selectedGroup = computed(() =>
  props.widgetType === 'plugin'
    ? (props.pluginWidget?.pluginName ?? '插件卡片')
    : groups.find((group) => group.items.some((item) => item.widgetType === props.widgetType))
        ?.title
);
const selectedTitle = computed(
  () =>
    props.pluginWidget?.contribution.title ??
    (props.widgetType === 'plugin' ? '请重新选择' : getHomeWidgetDefinition(props.widgetType).title)
);

function position() {
  const rect = anchor.value?.getBoundingClientRect();
  if (!rect) return;
  x.value = Math.round(rect.left);
  y.value = Math.round(rect.bottom + 4);
}
function toggle() {
  position();
  open.value = !open.value;
}
function select(type: HomeWidgetType, plugin?: HomePluginWidget) {
  open.value = false;
  emit('select', type, plugin);
}
watch(open, (visible, _, cleanup) => {
  if (!visible) return;
  window.addEventListener('resize', position);
  cleanup(() => window.removeEventListener('resize', position));
});
// 菜单展开时节点会移至 body，目录更新后重建整棵菜单，避免直接修改已移走的子节点。
const catalogVersion = ref(0);
watch(plugins, () => {
  catalogVersion.value++;
});
</script>

<template>
  <div ref="anchor" class="widget-type-menu">
    <UiButton
      block
      class="widget-type-menu__trigger"
      :active="open"
      aria-haspopup="menu"
      :aria-expanded="open"
      :title="[selectedGroup, selectedTitle].join(' / ')"
      @click="toggle"
    >
      <span class="widget-type-menu__path">{{ selectedGroup }} / </span>{{ selectedTitle }}
      <template #suffix>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="m4 6 4 4 4-4"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </template>
    </UiButton>
    <gt-menu
      v-if="open"
      :key="catalogVersion"
      visible
      :x="x"
      :y="y"
      aria-label="组件类型"
      outside-ignore-selector=".widget-type-menu__trigger"
      @gt-close="open = false"
    >
      <gt-menu-item v-for="group in groups" :key="group.title">
        {{ group.title }}
        <gt-menu slot="submenu" :aria-label="group.title">
          <gt-menu-item
            v-for="item in group.items"
            :key="item.widgetType"
            :data-type="item.widgetType"
            @gt-click="select(item.widgetType)"
          >
            <span
              slot="icon"
              class="widget-type-menu__sample"
              :style="{ background: item.defaultColor }"
            />
            {{ item.title }}
            <span v-if="widgetType === item.widgetType" slot="suffix">✓</span>
          </gt-menu-item>
        </gt-menu>
      </gt-menu-item>
      <gt-menu-divider />
      <gt-menu-item>
        插件卡片
        <gt-menu slot="submenu" aria-label="插件卡片">
          <gt-menu-item v-if="!pluginGroups.length" disabled>
            {{ plugins ? '暂无可用卡片' : '正在加载插件卡片…' }}
          </gt-menu-item>
          <gt-menu-item v-for="group in pluginGroups" :key="group.id">
            <span class="widget-type-menu__name" :title="group.name">{{ group.name }}</span>
            <gt-menu slot="submenu" :aria-label="group.name">
              <gt-menu-item
                v-for="widget in group.items"
                :key="widget.contribution.id"
                :data-plugin="group.id"
                :data-widget="widget.contribution.id"
                @gt-click="select('plugin', widget)"
              >
                <span class="widget-type-menu__name" :title="widget.contribution.title">{{
                  widget.contribution.title
                }}</span>
                <span v-if="pluginWidget === widget" slot="suffix">✓</span>
              </gt-menu-item>
            </gt-menu>
          </gt-menu-item>
        </gt-menu>
      </gt-menu-item>
    </gt-menu>
  </div>
</template>

<style lang="scss" scoped>
.widget-type-menu__trigger {
  width: 100%;
  min-width: 0;
  padding-inline: var(--ui-control-padding-x-md);
  background: var(--ui-input-bg);
  border-color: var(--ui-input-border);
  box-shadow: none;
  color: var(--ui-text-primary);

  &::part(label) {
    flex: 1;
    min-width: 0;
    display: block;
    text-align: left;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  &:hover,
  &[active] {
    border-color: var(--gt-color-primary);
  }
  svg {
    display: block;
  }
}
.widget-type-menu__path {
  color: var(--ui-text-muted);
  font-weight: 400;
}
.widget-type-menu__name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.widget-type-menu__sample {
  width: 14px;
  height: 14px;
  border-radius: 4px;
}
gt-menu-item {
  min-width: 144px;
}
</style>
