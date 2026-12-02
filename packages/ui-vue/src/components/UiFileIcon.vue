<script setup lang="ts">
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
withDefaults(defineProps<{ name: string; isDir?: boolean }>(), { isDir: false });
</script>
<template>
  <gt-file-icon :name="name" :is-dir="isDir" v-bind="$attrs" />
</template>
