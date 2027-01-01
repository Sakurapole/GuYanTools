<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { PluginPageDescriptor, PluginPageOpenTarget } from '@/contracts/plugin_host';
import { usePluginAppMenu } from '../../composables/usePluginAppMenu';
import UiIconButton from '../ui/UiIconButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiMenuDivider from '../ui/UiMenuDivider.vue';
import UiMenuItem from '../ui/UiMenuItem.vue';
import PluginPageMenuIcon from './PluginPageMenuIcon.vue';

const props = withDefaults(
  defineProps<{
    hostOverlay?: boolean;
    overlayOpen?: boolean;
    hideTrigger?: boolean;
    overlayPosition?: { x: number; y: number };
  }>(),
  { hostOverlay: false, overlayOpen: false, hideTrigger: false }
);
const emit = defineEmits<{
  openHostOverlay: [];
  closeHostOverlay: [];
  openPage: [page: PluginPageDescriptor];
}>();
const trigger = ref<HTMLElement | null>(null);
const position = ref({ x: 0, y: 0 });
const anchor = computed(() => props.overlayPosition ?? position.value);
const menu = usePluginAppMenu();
const openLabels = { main: '在主应用中打开', window: '在独立窗口中打开' };

function updatePosition() {
  const rect = trigger.value?.getBoundingClientRect();
  if (!rect) return;
  position.value = {
    x: Math.min(rect.left, Math.max(8, window.innerWidth - 240)),
    y: rect.bottom,
  };
}

function handleViewportChange() {
  if (menu.visible.value) updatePosition();
}

function toggle() {
  if (props.hostOverlay) {
    emit('openHostOverlay');
    return;
  }
  if (menu.visible.value) {
    menu.close();
    return;
  }
  updatePosition();
  void menu.open();
}

function closeMenu() {
  // A submenu selection also emits gt-close after the selected action has closed the menu.
  if (!menu.visible.value) return;
  menu.close();
  if (props.hostOverlay) emit('closeHostOverlay');
}

function execute(item: (typeof menu.items.value)[number]) {
  void menu.execute(item);
  if (props.hostOverlay) emit('closeHostOverlay');
}

async function openPage(
  item: (typeof menu.pages.value)[number],
  mode: PluginPageOpenTarget['mode']
) {
  await menu.openPage(
    item,
    mode,
    (page) => emit('openPage', page),
    props.hostOverlay ? window.hostOverlayApi : undefined
  );
  if (props.hostOverlay && mode === 'main') emit('closeHostOverlay');
}

watch(
  () => props.overlayOpen,
  (open) => {
    if (!props.hideTrigger) return;
    if (open) void menu.open(closeMenu);
    else menu.close();
  },
  { immediate: true }
);

onMounted(() => {
  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('scroll', handleViewportChange, true);
});
onBeforeUnmount(() => {
  menu.close();
  window.removeEventListener('resize', handleViewportChange);
  window.removeEventListener('scroll', handleViewportChange, true);
});
</script>

<template>
  <span ref="trigger" class="plugin-app-menu">
    <UiIconButton
      v-if="!hideTrigger"
      class="plugin-app-menu__trigger"
      variant="ghost"
      size="lg"
      shape="square"
      title="插件"
      aria-label="插件"
      :active="menu.visible.value || overlayOpen"
      :aria-expanded="menu.visible.value || overlayOpen"
      aria-haspopup="menu"
      @click="toggle"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 7V5a2 2 0 1 1 4 0v2h4a1 1 0 0 1 1 1v4h-2a2 2 0 1 0 0 4h2v4a1 1 0 0 1-1 1h-4v-2a2 2 0 1 0-4 0v2H8a1 1 0 0 1-1-1v-4H5a2 2 0 1 1 0-4h2V8a1 1 0 0 1 1-1z"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </UiIconButton>
  </span>
  <Teleport v-if="!hostOverlay || hideTrigger" to="body">
    <UiMenu
      :visible="menu.visible.value"
      :x="anchor.x"
      :y="anchor.y"
      outside-ignore-selector=".plugin-app-menu__trigger"
      @close="closeMenu"
    >
      <!-- gt-menu moves its children into a portal. Keep a stable parent for async updates. -->
      <div class="plugin-app-menu__entries" :style="{ '--menu-anchor-y': `${anchor.y}px` }">
        <UiMenuItem v-if="menu.loading.value" disabled>正在加载插件…</UiMenuItem>
        <UiMenuItem v-else-if="!menu.pages.value.length && !menu.items.value.length" disabled>
          暂无可用插件菜单
        </UiMenuItem>
        <UiMenuItem
          v-for="item in menu.pages.value"
          :key="`${item.page.pluginId}:${item.page.pageId}`"
          :title="item.mode === 'both' ? undefined : `${openLabels[item.mode]}「${item.title}」`"
          @click="item.mode !== 'both' && openPage(item, item.mode)"
        >
          <template #icon><PluginPageMenuIcon :mode="item.mode" /></template>
          <span class="plugin-app-menu__title">{{ item.title }}</span>
          <gt-menu v-if="item.mode === 'both'" slot="submenu" :aria-label="item.title">
            <UiMenuItem
              v-for="(label, mode) in openLabels"
              :key="mode"
              @click="openPage(item, mode)"
            >
              <template #icon><PluginPageMenuIcon :mode="mode" /></template>
              {{ label }}
            </UiMenuItem>
          </gt-menu>
        </UiMenuItem>
        <UiMenuDivider v-if="menu.pages.value.length && menu.items.value.length" />
        <UiMenuItem
          v-for="item in menu.items.value"
          :key="`${item.pluginId}:${item.contribution.id}`"
          @click="execute(item)"
        >
          {{ item.contribution.title }}
        </UiMenuItem>
      </div>
    </UiMenu>
  </Teleport>
</template>

<style lang="scss" scoped>
.plugin-app-menu {
  display: inline-flex;
  align-items: stretch;
  -webkit-app-region: no-drag;
}

.plugin-app-menu__entries {
  max-height: min(480px, calc(100vh - var(--menu-anchor-y) - 24px));
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track);
}

.plugin-app-menu__title {
  max-width: min(260px, calc(100vw - 88px));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
