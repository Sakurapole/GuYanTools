<script setup lang="ts">
import { ref } from 'vue';
import { useWidget } from '../../../../../../packages/plugin-sdk/src/remote_vue.js';
import {useWorkbench,jobDetail,jobLabel} from '../runtime';
import {MODEL_CATALOG,taskLabel} from '../model_catalog';
import Library from './Library.vue';
import Environment from './Environment.vue';
const widget=useWidget();
const {state,model,config,environment,current,supported,blocked,act,refresh,saveModel,setDevice,pick,run,cancel,open}=useWorkbench();
const tabs=['工作台','模型库','运行环境'] as const;
const tab=ref<typeof tabs[number]>('工作台');
const files=[['input','输入图片','PNG / JPG / WebP / BMP'],['weights','模型权重','匹配倍率的 .pth'],['output','输出目录','保存为 PNG']] as const;
function scaleTo(n:number){ if(state.scale!==n){state.scale=n; delete state.files.weights;} }
</script>
<template>
  <main class="studio" :class="{dark:widget.theme==='dark', compact:widget.width<790}">
    <header class="bar"><div><span class="eyebrow">IMAGE LAB</span><h1>AI 图像处理</h1></div>
      <nav><button v-for="t in tabs" :key="t" :aria-pressed="tab===t" @click="tab=t">{{t}}</button></nav>
      <button :disabled="!!state.busy" @click="act('刷新环境',refresh)">刷新环境</button>
    </header>
    <p v-if="state.busy" role="status">{{state.busy}}…</p>
    <p v-if="state.error" role="alert">{{state.error}}</p>
    <section v-if="current" class="box"><div class="bar"><strong>{{jobLabel(current)}}</strong><button :disabled="!!state.busy" @click="cancel">取消任务</button></div>
      <progress :value="current.progress" :max="1"></progress><small>{{jobDetail(current)}}</small>
    </section>
    <Library v-if="tab==='模型库'" @use="tab='工作台'"/>
    <Environment v-else-if="tab==='运行环境'"/>
    <div v-else class="columns">
      <section class="box stack">
        <div class="bar"><h2>处理素材</h2><small>本地文件 · 无需上传</small></div>
        <div v-for="[kind,title,hint] in files" :key="kind" class="line">
          <div><strong>{{title}}</strong><small>{{state.files[kind]?.name || hint}}</small></div>
          <button :disabled="!!state.busy || !!current || (kind==='weights' && !supported)" @click="act('选择'+title,()=>pick(kind))">选择{{title}}</button>
        </div>
        <template v-if="supported">
          <p>从官方权重包解压与倍率匹配的 .pth，仅使用可信来源。切换模型或倍率后需重选权重。</p>
          <button @click="open(model.assets[0].url)" :disabled="!!state.busy">获取官方权重包</button>
        </template>
        <h2>最近任务</h2><small v-if="!state.jobs.length">暂无本地任务</small>
        <div v-for="job in state.jobs" :key="job.id" class="history"><strong>{{jobLabel(job)}}</strong><small>{{jobDetail(job)}}</small></div>
      </section>
      <aside class="box stack">
        <div class="bar"><h2>处理方案</h2><button @click="tab='模型库'">浏览 {{MODEL_CATALOG.length}} 个模型</button></div>
        <select aria-label="工作台模型" :disabled="!!state.busy || !!current" @change="act('选择模型',()=>saveModel(($event.target as HTMLSelectElement).value))">
          <option v-for="m in MODEL_CATALOG" :key="m.id" :value="m.id" :selected="state.modelId===m.id">{{state.configs[m.id].alias || m.name}} · {{taskLabel(m.tasks[0])}}</option>
        </select>
        <p>{{model.description}}</p>
        <small>{{config.tasks.map(taskLabel).join(' / ')}} · {{config.backend.toUpperCase()}}</small>
        <template v-if="supported">
          <strong>放大倍率</strong>
          <div class="row"><button v-for="n in [2,3,4]" :key="n" :aria-pressed="n===state.scale" :disabled="!!state.busy || !!current" @click="scaleTo(n)">{{n}}×</button></div>
          <strong>分块模式</strong>
          <div class="row"><button v-for="(label,i) in ['整图','大块','平衡','低显存','最低显存']" :key="i" :aria-pressed="state.tile===i" :disabled="!!state.busy || !!current" @click="state.tile=i">{{label}}</button></div>
          <strong>推理设备</strong><div class="row"><button v-for="d in (['cpu','cuda'] as const)" :key="d" :disabled="!!state.busy || !!current" :aria-pressed="state.device===d" @click="act('检查设备',()=>setDevice(d))">{{d.toUpperCase()}}</button>
          <button v-if="state.device==='cuda'" :aria-pressed="state.half" :disabled="!!state.busy || !!current" @click="state.half=!state.half">FP16 半精度</button></div>
          <button @click="tab='运行环境'">{{environment?.label || '选择运行环境'}} · {{state.ready?'依赖就绪':'待检查'}}</button>
        </template>
        <small v-if="blocked">{{blocked}}</small><button class="primary" :disabled="!!blocked || !!state.busy" @click="run">开始处理</button>
      </aside>
    </div>
  </main>
</template>
