<script setup lang="ts">
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
withDefaults(
  defineProps<{ label?: string; hint?: string; value?: string | number; bordered?: boolean }>(),
  { label: '', hint: '', value: '', bordered: true }
);
</script>
<template>
  <gt-setting-row :label="label" :hint="hint" :value="value" :bordered="bordered" v-bind="$attrs"
    ><span v-if="$slots.label" slot="label"><slot name="label" /></span
    ><span v-if="$slots.hint" slot="hint"><slot name="hint" /></span
    ><span v-if="$slots.value" slot="value"><slot name="value" /></span><slot
  /></gt-setting-row>
</template>
