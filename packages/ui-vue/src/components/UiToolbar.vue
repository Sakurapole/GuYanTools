<script setup lang="ts">
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
withDefaults(
  defineProps<{
    density?: 'compact' | 'normal';
    wrap?: boolean;
    align?: 'start' | 'center' | 'end' | 'between';
  }>(),
  { density: 'normal', wrap: false, align: 'start' }
);
</script>
<template>
  <gt-toolbar :density="density" :wrap="wrap" :align="align" v-bind="$attrs"
    ><span v-if="$slots.leading" slot="leading"><slot name="leading" /></span><slot /><span
      v-if="$slots.trailing"
      slot="trailing"
      ><slot name="trailing" /></span
  ></gt-toolbar>
</template>
