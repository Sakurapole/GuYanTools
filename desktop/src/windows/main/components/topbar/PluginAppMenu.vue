<script lang="ts" setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { usePluginAppMenu } from '../../composables/usePluginAppMenu';
import UiIconButton from '../ui/UiIconButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiMenuItem from '../ui/UiMenuItem.vue';

const props = withDefaults(
  defineProps<{
    hostOverlay?: boolean;
    overlayOpen?: boolean;
    hideTrigger?: boolean;
    overlayPosition?: { x: number; y: number };
  }>(),
  { hostOverlay: false, overlayOpen: false, hideTrigger: false }
);
const emit = defineEmits<{ openHostOverlay: []; closeHostOverlay: [] }>();
const trigger = ref<HTMLElement | null>(null);
const position = ref({ x: 0, y: 0 });
const menu = usePluginAppMenu();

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
  menu.close();
  if (props.hostOverlay) emit('closeHostOverlay');
}

function execute(item: (typeof menu.items.value)[number]) {
  void menu.execute(item);
  if (props.hostOverlay) emit('closeHostOverlay');
}

watch(() => props.overlayOpen, (open) => {
  if (!props.hostOverlay) return;
  if (open) void menu.open();
  else menu.close();
}, { immediate: true });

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
  <Teleport v-if="!hostOverlay || overlayOpen" to="body">
    <UiMenu
      :visible="menu.visible.value"
      :x="props.overlayPosition?.x ?? position.x"
      :y="props.overlayPosition?.y ?? position.y"
      outside-ignore-selector=".plugin-app-menu__trigger"
      @close="closeMenu"
    >
      <UiMenuItem v-if="menu.items.value.length === 0" disabled>暂无可用插件菜单</UiMenuItem>
      <UiMenuItem
        v-for="item in menu.items.value"
        :key="`${item.pluginId}:${item.contribution.id}`"
        @click="execute(item)"
      >{{ item.contribution.title }}</UiMenuItem>
    </UiMenu>
  </Teleport>
</template>

<style lang="scss" scoped>
.plugin-app-menu {
  display: inline-flex;
  align-items: stretch;
  -webkit-app-region: no-drag;
}
</style>
