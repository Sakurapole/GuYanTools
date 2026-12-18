<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type {ModelPackageRecord, ModelPackageManager, ModelRuntimeDiagnostics, ModelPackageChangeInput} from '../../../../../../packages/plugin-sdk/src/contracts.js';
import {ENVIRONMENT_MANAGERS, MANAGER_PREFERENCE_KEY, environmentManagerOf, selectManagerEnvironment, packageManagersFor, type EnvironmentManager} from '../environment-manager';
import {useWorkbench,compatible,managed} from '../runtime';
const {api,models,state,environment,current,act,refresh,onJob,setDevice}=useWorkbench();
const name=ref('图像超分'),base=ref(''),selectedId=ref(''),confirmRemoval=ref(false);
const tool=ref<ModelPackageManager>('pip'), specs=ref(''), search=ref(''), report=ref('');
const packages=ref<ModelPackageRecord[]>(), diagnostics=ref<ModelRuntimeDiagnostics>();
const locked=computed(()=>!!state.busy || !!current.value);
const bases=computed(()=>state.snapshot.environments.filter(compatible));
const visible=computed(()=>state.snapshot.environments.filter(e=>environmentManagerOf(e)===state.manager));
const selected=computed(()=>visible.value.find(e=>e.id===selectedId.value));
const canWrite=computed(()=>!!selected.value && managed(selected.value));
const tools=computed(()=>packageManagersFor(state.manager));
const available=computed(()=>state.manager==='venv' ? !!base.value : state.snapshot.tools.some(t=>t.kind===state.manager));
const profiles=computed(()=>state.profiles.filter(p=>p.device===state.device));
const profile=ref('');
const matches=computed(()=>packages.value?.filter(p=>p.name.toLowerCase().includes(search.value.toLowerCase()))||[]);
watch(profiles,list=>{ profile.value=list.find(p=>p.id==='cu121')?.id || list[0]?.id || '' },{immediate:true});
function resetPackages(){ packages.value=undefined; report.value=''; specs.value=''; search.value=''; }
function view(id:string){ selectedId.value=id; diagnostics.value=undefined; confirmRemoval.value=false; resetPackages(); tool.value=tools.value[0]; }
watch(()=>[state.environmentRevision,state.manager],()=>{
  if(!bases.value.some(e=>e.id===base.value)) base.value=bases.value[0]?.id || '';
  view(selectManagerEnvironment(state.snapshot.environments,state.manager,selectedId.value,environment.value?.id) || visible.value[0]?.id || '');
},{immediate:true});
function switchManager(manager:EnvironmentManager){
  void act('切换管理器',async()=>{await api.storage.set(MANAGER_PREFERENCE_KEY,manager);state.manager=manager;});
}
async function importEnv(){
  const env=await models.importEnvironment();
  if(!env) return;
  state.manager=environmentManagerOf(env) || 'venv';
  await refresh(); view(env.id);
}
async function create(){
  const manager=state.manager;
  onJob(await models.createManagedEnvironment({manager,name:name.value.trim(),pythonVersion:'3.10',...(manager==='venv'?{baseId:base.value}:{})}));
}
async function activateEnv(){
  if(!canWrite.value || !selected.value || !compatible(selected.value)) return;
  await models.selectEnvironment(selectedId.value); await refresh();
}
async function remove(){
  if(!confirmRemoval.value || !selected.value || selectedId.value===environment.value?.id) return;
  confirmRemoval.value=false; onJob(await models.removeEnvironment(selectedId.value));
}
async function list(){packages.value=await models.listPackages(selectedId.value,tool.value);}
async function change(action:ModelPackageChangeInput['action']){
  if(!canWrite.value) return;
  const items=specs.value.trim().split(/\s+/);
  onJob(await models.changePackages({environmentId:selectedId.value,manager:tool.value,action,packages:items}));
}
async function check(){const result=await models.checkPackages(selectedId.value,tool.value);report.value=(result.ok?'检查通过':'检查失败')+' · '+result.details;}
async function inspect(){diagnostics.value=await models.inspectRuntime(selectedId.value || undefined);}
</script>
<template>
<div class="stack">
<section class="box stack">
  <div class="bar"><h2>推理环境 · {{environment?.label || '未选择'}}</h2><small>{{state.ready?'依赖就绪':'依赖未就绪'}} · Python 3.10</small></div>
  <div class="row">
    <button v-for="d in (['cpu','cuda'] as const)" :key="d" :aria-pressed="state.device===d" :disabled="locked" @click="act('检查设备',()=>setDevice(d))">{{d.toUpperCase()}}</button>
    <select aria-label="依赖方案" :disabled="locked" @change="profile=($event.target as HTMLSelectElement).value">
      <option v-for="p in profiles" :key="p.id" :value="p.id" :selected="profile===p.id">{{p.label}}</option>
    </select>
    <button :disabled="locked || !profile || !environment || !managed(environment) || !compatible(environment)" @click="act('安装依赖',async()=>onJob(await models.installDependencies(state.device,profile)))">安装推理依赖</button>
    <button :disabled="locked || !environment" @click="act('清除选择',async()=>{await models.clearActiveEnvironment();await refresh()})">恢复默认环境</button>
  </div>
  <small>依赖安装到上方推理环境。切换下方管理器只改变浏览范围，不会切换推理环境。</small>
  <p v-for="(error,i) in state.snapshot.errors.slice(0,6)" :key="i" role="alert">{{error.slice(0,500)}}</p>
</section>
<div class="columns">
<section class="box stack">
  <h2>Python 环境</h2><div class="row"><button v-for="m in ENVIRONMENT_MANAGERS" :key="m.value" :disabled="locked" :aria-pressed="state.manager===m.value" @click="switchManager(m.value)">{{m.label}}</button></div>
  <button v-for="env in visible" :key="env.id" class="line" :aria-pressed="env.id===selectedId" :disabled="locked" @click="view(env.id)"><strong>{{env.label}}</strong><span>{{env.version}} · {{env.id===environment?.id?'推理中使用':managed(env)?'托管':'只读'}}</span></button>
  <p v-if="!visible.length">此管理器下暂无环境</p>
  <template v-if="selected">
    <small>{{selected.pythonPath}}</small>
    <p v-if="!canWrite">外部环境仅供查看。请创建托管环境用于推理和安装依赖。</p>
    <div class="row"><button class="primary" :disabled="locked || !canWrite || !compatible(selected) || selectedId===environment?.id" @click="act('启用环境',activateEnv)">用于推理</button>
    <button :disabled="locked || selectedId===environment?.id || selected.kind==='managed'" @click="confirmRemoval=true">移除环境</button></div>
    <div v-if="confirmRemoval" class="stack"><p role="alert">{{canWrite?'将删除此托管环境及其文件':'仅移除导入记录，不删除文件'}}：{{selected.label}}</p><div class="row"><button :disabled="locked" @click="act('移除环境',remove)">确认移除</button><button @click="confirmRemoval=false">返回</button></div></div>
  </template>
  <h2>新建托管环境</h2>
  <input aria-label="环境名称" :value="name" :maxlength="80" :disabled="locked" @input="name=($event.target as HTMLInputElement).value"/>
  <select v-if="state.manager==='venv'" aria-label="基础 Python" :disabled="locked" @change="base=($event.target as HTMLSelectElement).value">
    <option v-for="env in bases" :key="env.id" :value="env.id" :selected="base===env.id">{{env.label}} · {{env.version}}</option>
  </select>
  <small v-if="!available">未检测到 {{state.manager==='venv'?'Python 3.10':state.manager}}</small>
  <div class="row"><button :disabled="locked || !available || !name.trim()" @click="act('创建环境',create)">创建环境</button>
    <button :disabled="locked" @click="act('导入环境',importEnv)">导入环境</button>
    <button v-if="state.manager==='conda' && !available" :disabled="locked" @click="act('安装 Miniforge',async()=>{await models.installMiniforge();await refresh()})">安装 Miniforge</button></div>
</section>
<aside class="box stack">
  <div class="bar"><h2>运行诊断</h2><button :disabled="locked" @click="act('诊断环境',inspect)">诊断环境</button></div>
  <template v-if="diagnostics">
    <small>{{diagnostics.platform}} · {{diagnostics.architecture}} · 驱动支持 CUDA {{diagnostics.driverCudaMax || '未知'}}</small>
    <small v-for="g in diagnostics.gpus" :key="g.index">{{g.name}} · {{g.memoryMiB}} MiB · {{g.driverVersion}}</small>
    <small v-if="diagnostics.framework">Torch {{diagnostics.framework.torch || '未检测到'}} · CUDA {{diagnostics.framework.cudaAvailable?'可用':'不可用'}} · {{diagnostics.framework.errorCode || diagnostics.framework.probeStatus}}</small>
    <p v-for="(w,i) in diagnostics.warnings.slice(0,6)" :key="i">{{w.slice(0,500)}}</p>
  </template>
  <h2>软件包 · {{selected?.label || '请选择环境'}}</h2>
  <template v-if="selected">
    <div class="row"><button v-for="t in tools" :key="t" :aria-pressed="tool===t" :disabled="locked" @click="tool=t;resetPackages()">{{t}}</button></div>
    <div class="row"><button :disabled="locked" @click="act('读取软件包',list)">列出软件包</button><button :disabled="locked" @click="act('检查软件包',check)">检查冲突</button><button :disabled="locked" @click="act('导出清单',async()=>{report=await models.exportPackages(selectedId,tool)})">导出清单</button></div>
    <textarea v-if="report" aria-label="检查或导出结果" :readonly="true" :rows="6" :value="report.slice(0,8000)"></textarea><small v-if="report.length>8000">仅展示前 8000 字符</small>
    <template v-if="canWrite">
      <input aria-label="软件包规格" placeholder="包名或 包名==版本，用空格分隔" :disabled="locked" :value="specs" @input="specs=($event.target as HTMLInputElement).value"/>
      <div class="row"><button v-for="(label,action) in {install:'安装',upgrade:'升级',remove:'卸载'}" :key="action" :disabled="locked || !specs.trim()" @click="act(label,()=>change(action))">{{label}}</button></div>
    </template>
    <template v-if="packages">
      <input aria-label="搜索软件包" type="search" :value="search" placeholder="搜索软件包" @input="search=($event.target as HTMLInputElement).value"/>
      <small>匹配 {{matches.length}} 项 · 最多显示 40 项</small>
      <small v-for="p in matches.slice(0,40)" :key="p.name">{{p.name}} · {{p.version}}</small>
    </template>
  </template>
</aside>
</div>
</div>
</template>
