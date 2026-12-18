<script setup lang="ts">
import {computed, ref} from 'vue';
import {MODEL_CATALOG, TASKS, filterModels, taskLabel, assetSize, type ModelConfiguration} from '../model_catalog';
import {useWorkbench} from '../runtime';
const emit=defineEmits<{use:[]}>();
const {state,model,config,act,saveModel,open,current}=useWorkbench();
const query=ref(''), task=ref('all');
const results=computed(()=>filterModels(MODEL_CATALOG,task.value,query.value));
const asset=computed(()=>model.value.assets.find(a=>a.id===config.value.assetId)!);
const locked=computed(()=>!!state.busy || !!current.value);
function update(change:Partial<ModelConfiguration>){void act('保存偏好',()=>saveModel(state.modelId,change))}
</script>
<template>
<div class="columns">
  <section class="box stack">
    <div class="bar"><h2>模型库 · {{results.length}} / {{MODEL_CATALOG.length}}</h2><small>{{TASKS.length}} 类任务</small></div>
    <input aria-label="搜索模型" type="search" placeholder="搜索模型、作者、许可或任务" :value="query" @input="query=($event.target as HTMLInputElement).value"/>
    <div class="row"><button :aria-pressed="task==='all'" @click="task='all'">全部</button><button v-for="t in TASKS" :key="t.id" :title="t.description" :aria-pressed="task===t.id" @click="task=t.id">{{t.label}}</button></div>
    <p v-if="!results.length">没有匹配的模型，请调整筛选条件。</p>
    <button class="line" v-for="m in results" :key="m.id" :disabled="locked" :aria-pressed="state.modelId===m.id" @click="act('选择模型',()=>saveModel(m.id))">
      <strong>{{m.name}}</strong><span>{{!state.configs[m.id].enabled?'已停用':m.runtimeAdapter?'本地适配':m.tasks.map(taskLabel).join(' / ')}}</span>
    </button>
  </section>
  <aside class="box stack">
    <span class="eyebrow">{{model.author}} · {{model.version}}</span><h2>{{model.name}}</h2>
    <p>{{model.description}}</p><small>{{model.resources}}</small>
    <small>输入：{{model.inputs.join(' / ')}} · 原生后端：{{model.nativeBackends.join(' / ')}}</small>
    <p v-if="!model.runtimeAdapter">仅供查阅 · 尚无本地推理适配器，不能使用 Real-CUGAN 加载。</p>
    <div class="row"><button @click="open(model.sourceUrl)">项目主页</button><button @click="open(model.licenseUrl)">许可 · {{model.license}}</button></div>
    <small v-if="model.licenseNote">{{model.licenseNote}}</small>
    <strong>权重与资源 · {{model.assets.length}}</strong>
    <select aria-label="模型资源" :disabled="locked" @change="update({assetId:($event.target as HTMLSelectElement).value})">
      <option v-for="a in model.assets" :key="a.id" :value="a.id" :selected="asset.id===a.id">{{a.label}}</option>
    </select>
    <small>{{asset.format}} · {{assetSize(asset.sizeBytes)}} · {{asset.access==='public'?'公开资源':'需按上游要求获取'}} · 收录于 {{asset.checkedAt}}</small>
    <small v-if="asset.sha256">SHA256 · {{asset.sha256}}</small>
    <button @click="open(asset.url)" :disabled="!!state.busy">打开资源链接</button>
    <label>工作台别名<input :key="model.id" :disabled="locked" :value="config.alias" :maxlength="80" :placeholder="model.name" @change="update({alias:($event.target as HTMLInputElement).value})"/></label>
    <div class="row"><button :disabled="locked" @click="update({enabled:!config.enabled})">{{config.enabled?'停用模型':'启用模型'}}</button>
    <button :disabled="locked || !config.enabled" class="primary" @click="emit('use')">在工作台查看</button></div>
  </aside>
</div>
</template>
