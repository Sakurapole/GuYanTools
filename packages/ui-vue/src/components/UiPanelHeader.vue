<script setup lang="ts">
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
defineProps<{ title: string; subtitle?: string }>();
</script>
<template>
  <gt-panel-header :heading="title" :subtitle="subtitle" v-bind="$attrs"
    ><span v-if="$slots.actions" slot="actions"><slot name="actions" /></span
  ></gt-panel-header>
</template>
