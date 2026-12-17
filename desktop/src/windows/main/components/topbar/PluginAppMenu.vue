<script lang="ts" setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { usePluginAppMenu } from '../../composables/usePluginAppMenu';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiMenuItem from '../ui/UiMenuItem.vue';

const props = withDefaults(
  defineProps<{
    hostOverlay?: boolean;
    overlayOpen?: boolean;
    hideTrigger?: boolean;
    overlayPosition?: { x: number; y: number };
  }>(),
  { hostOverlay: false, overlayOpen: false, hideTrigger: false, overlayPosition: () => ({ x: 0, y: 0 }) }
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

watch(
  () => props.overlayPosition,
  (next) => { (position.value = next); },
  { deep: true, immediate: true }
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
    <UiButton
      v-if="!hideTrigger"
      class="plugin-app-menu__trigger"
      variant="ghost"
      size="sm"
      type="button"
      :aria-expanded="menu.visible.value || overlayOpen"
      aria-haspopup="menu"
      @click="toggle"
    >插件</UiButton>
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
  align-items: center;
  -webkit-app-region: no-drag;
}

.plugin-app-menu__trigger {
  min-height: 28px;
  color: var(--ui-text-primary);
}
</style>
