<script setup lang="ts">
import { ref, computed } from 'vue';
import type { Content } from './page';
import { parseDrawio } from '../format/drawio';
const {data}=defineProps<{data?:Content}>();
const graph=computed(()=>{try{return data?parseDrawio(data.source):null;} catch {return null;}});
const preview=computed(()=>graph.value?.texts.join(' · ').slice(0,150)||'空白图表');
const details = ref(false);
</script>
<template>
<article>
<strong>Drawio 图表</strong>
<p v-if="!data">暂无已保存内容</p>
<template v-else>
<p>{{ details ? (graph?.nodes.length??0)+' 个节点 · '+(graph?.edges.length??0)+' 条连线' : preview }}</p>
<button type="button" data-action-key="details" @click="details = !details">{{details ? '查看摘要' : '查看统计'}}</button>
</template>
</article>
</template>
