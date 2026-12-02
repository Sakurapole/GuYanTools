<script setup lang="ts">
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
withDefaults(defineProps<{ href?: string; target?: string; rel?: string }>(), {
  href: '',
  target: '',
  rel: '',
});
</script>
<template>
  <gt-link :href="href" :target="target" :rel="rel" v-bind="$attrs"><slot /></gt-link>
</template>
