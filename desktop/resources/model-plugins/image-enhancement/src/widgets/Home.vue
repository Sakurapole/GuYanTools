<script setup lang="ts">
import {computed} from 'vue';
import {useWidget} from '../../../../../../packages/plugin-sdk/src/remote_vue.js';
import {useWorkbench,jobLabel} from '../runtime';
const widget=useWidget();const {state,model,current,environment,openPage}=useWorkbench();
const status=computed(()=>current.value?'RUNNING':state.ready?'READY':'SETUP');
</script>
<template>
<article class="home-card" :class="{dark:widget.theme==='dark'}"><div class="card-head"><div><span class="eyebrow">LOCAL MODEL LAB</span><h2>AI 图像处理</h2></div><span class="badge">{{status}}</span></div>
<div class="metric"><div><span>当前模型</span><strong>{{model.name}}</strong></div><div><span>运行环境</span><strong>{{environment?.label || '未选择'}}</strong></div></div>
<p>{{current?jobLabel(current):state.error|| (state.ready?'环境已就绪，可开始处理。':'请打开工作台完成环境配置。')}}</p><button @click="openPage">打开工作台</button></article>
</template>
