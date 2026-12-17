<script lang="ts" setup>
import { computed } from 'vue';
import PluginAIToolsPanel from './PluginAIToolsPanel.vue';
const props = defineProps<{ conversationId: string; providerId: string; modelId: string }>();
const scope = computed(() => ({
  conversationId: props.conversationId,
  providerId: props.providerId,
  modelId: props.modelId,
}));
</script>
<template><PluginAIToolsPanel :key="JSON.stringify(scope)" :scope="scope" /></template>
