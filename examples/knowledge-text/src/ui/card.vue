<script setup lang="ts">
import { ref, computed } from 'vue';
import type { Content } from './page';
const {data} = defineProps<{ data?: Content }>();
const preview = computed(() => data?.content.trim().slice(0,100) || '空白草稿');
const details = ref(false);
</script>
<template>
<article>
<strong>{{ data?.fileName || '文本草稿' }}</strong>
<p v-if="!data">暂无已保存内容</p>
<template v-else>
<p>{{ details ? data.content.length + ' 个字符 · ' + data.content.split('\n').length + ' 行' : preview }}</p>
<button type="button" data-action-key="details" @click="details = !details">{{details ? '查看摘要' : '查看统计'}}</button>
</template>
</article>
</template>
