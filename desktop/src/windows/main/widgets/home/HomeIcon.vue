<script lang="ts">
import type { Component } from 'vue';
import IconRenderer from '../../components/ui/IconRenderer.vue';
import ToolIcon from '../../components/svgs/icons/ToolIcon.vue';
import SettingsIcon from '../../components/svgs/icons/SettingsIcon.vue';
import VideoIcon from '../../components/svgs/icons/VideoIcon.vue';
import AudioIcon from '../../components/svgs/icons/AudioIcon.vue';
import EditIcon from '../../components/svgs/icons/EditIcon.vue';
import ConvertIcon from '../../components/svgs/icons/ConvertIcon.vue';
import ApiIcon from '../../components/svgs/icons/ApiIcon.vue';
import CategoryMediaIcon from '../../components/svgs/icons/CategoryMediaIcon.vue';
import CategoryTextIcon from '../../components/svgs/icons/CategoryTextIcon.vue';
import CategoryDevIcon from '../../components/svgs/icons/CategoryDevIcon.vue';

// The seeded workspace uses local preset keys and must work on first offline launch.
const presets = new Map<string, Component>([
  ['tool', ToolIcon],
  ['settings', SettingsIcon],
  ['video', VideoIcon],
  ['audio', AudioIcon],
  ['edit', EditIcon],
  ['convert', ConvertIcon],
  ['api', ApiIcon],
  ['category-tools', ToolIcon],
  ['category-media', CategoryMediaIcon],
  ['category-text', CategoryTextIcon],
  ['category-dev', CategoryDevIcon],
  ['iconify:mdi:wrench', ToolIcon],
]);
</script>

<script lang="ts" setup>
import { computed } from 'vue';

const props = defineProps<{ icon: string; label: string; size: number }>();
const preset = computed(() => presets.get(props.icon));
</script>

<template>
  <component :is="preset" v-if="preset" :width="size" :height="size" aria-hidden="true" />
  <span
    v-else
    class="home-icon"
    aria-hidden="true"
    :style="{ width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.65) + 'px' }"
  >
    <IconRenderer :icon="icon" :size="size" />
    <span class="home-icon__fallback">{{ Array.from(label)[0] }}</span>
  </span>
</template>

<style scoped>
.home-icon {
  display: grid;
  place-items: center;
  line-height: 1;
  font-weight: 650;
}
.home-icon > * {
  grid-area: 1 / 1;
}
.home-icon:has(svg:not(:empty), img) .home-icon__fallback {
  display: none;
}
</style>
