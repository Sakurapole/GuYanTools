<script setup lang="ts">
import { ref, computed } from 'vue';
import type { Content } from './page';
const {data}=defineProps<{data?:Content}>();
const preview=computed(()=>data?.document.elements.map(item=>item.text||item.type).join(' · ').slice(0,150)||'空白画布');
const details = ref(false);
</script>
<template>
<article>
<strong>Excalidraw 画布</strong>
<p v-if="!data">暂无已保存内容</p>
<template v-else>
<p>{{ details ? data.document.elements.length+' 个元素' : preview }}</p>
<button type="button" data-action-key="details" @click="details = !details">{{details ? '查看摘要' : '查看统计'}}</button>
</template>
</article>
</template>
