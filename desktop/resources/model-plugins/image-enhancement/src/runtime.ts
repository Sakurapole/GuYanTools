import { computed, inject, reactive, type InjectionKey } from 'vue';
import type {JobRecord, ModelFileHandle, ModelEnvironmentSnapshot, ModelDependencyProfile, ModelPythonEnvironment, PluginRuntimeApi} from '../../../../../packages/plugin-sdk/src/contracts.js';
import { MODEL_CATALOG, CATALOG_STORAGE_KEY, canRunModel, createCuganOptions, sanitizeConfigurations, sanitizeConfiguration, type ModelConfiguration } from './model_catalog';
import { isEnvironmentManager, MANAGER_PREFERENCE_KEY, type EnvironmentManager } from './environment-manager';

type Device = 'cpu' | 'cuda';
type Kind = ModelFileHandle['kind'];
export const managed = (env:ModelPythonEnvironment) => !!env.managed || env.kind === 'managed';
export const compatible = (env:ModelPythonEnvironment) => env.version.startsWith('3.10.');
const running = (job:JobRecord) => job.status === 'queued' || job.status === 'running';
const labels:Record<string,string> = {'model-inference':'图像超分','model-environment-create':'创建环境','model-environment-remove':'移除环境','model-dependencies':'安装依赖','model-packages':'变更软件包'};
const phases:Record<string,string> = {queued:'排队中',running:'运行中',cancelled:'已取消',completed:'已完成',failed:'失败',paused:'已暂停'};
export function jobLabel(job:JobRecord) {
  return (labels[job.kind] || job.kind) + ' · ' + (phases[job.status] || job.status) + ' · ' + Math.round(job.progress*100) + '%';
}
export function jobDetail(job:JobRecord) {
  if(job.status==='failed') return String(job.error || job.currentStep || '任务失败').slice(-1000);
  const output = job.output as {fileName?:string} | undefined;
  return (job.status==='completed' && output?.fileName) || job.currentStep || '';
}
export function createWorkbench(api:PluginRuntimeApi, pluginId:string, signal:AbortSignal) {
  const command = pluginId + '.run';
  const models = api.models;
  const state = reactive({
    modelId:'real-cugan', configs:sanitizeConfigurations(null), device:'cpu' as Device,
    scale:2, tile:2, half:false, files:{} as Partial<Record<Kind,ModelFileHandle>>,
    snapshot:{environments:[],tools:[],errors:[]} as ModelEnvironmentSnapshot,
    manager:'venv' as EnvironmentManager, profiles:[] as ModelDependencyProfile[],
    ready:false, busy:'正在读取配置', error:'', jobs:[] as JobRecord[], environmentRevision:0,
  });
  const model = computed(()=>MODEL_CATALOG.find(m=>m.id===state.modelId)!);
  const config = computed(()=>state.configs[state.modelId]);
  const environment = computed(()=> state.snapshot.environments.find(e=>state.snapshot.activeId ? e.id===state.snapshot.activeId : e.active));
  const current = computed(()=> state.jobs.find(running));
  const supported = computed(()=>canRunModel(model.value,config.value.tasks[0],state.device));
  const blocked = computed(()=> {
    if (!config.value.enabled) return '此模型已停用';
    if(!supported.value) return '仅供查阅 · 尚无本地推理适配器';
    if(current.value) return '已有任务正在执行';
    if(!environment.value) return '请在运行环境中启用托管环境';
    if(!state.ready) return '请检查推理依赖';
    if(!state.files.input || !state.files.weights || !state.files.output) return '请选择图片、权重和输出目录';
    return '';
  });
  let refreshPending=false;
  async function act(label:string, action:()=>Promise<unknown>) {
    if(signal.aborted || state.busy) return;
    state.error=''; state.busy=label;
    try { await action(); }
    catch(error){ state.error=label+'：'+(error instanceof Error ? error.message : String(error)).slice(0,1000); }
    finally {
      state.busy='';
      if(refreshPending && !signal.aborted){refreshPending=false; void act('刷新环境',refresh);}
    }
  }
  function record(job:JobRecord) {
    if(signal.aborted || job.pluginId!==pluginId || !Object.hasOwn(labels,job.kind)) return false;
    const previous=state.jobs.find(item=>item.id===job.id);
    // A running/terminal event can arrive before the original queued RPC response.
    if(previous && (!running(previous) || (previous.status==='running' && job.status==='queued'))) return false;
    state.jobs=[job,...state.jobs.filter(item=>item.id!==job.id)].slice(0,8);
    return true;
  }
  function onJob(job:JobRecord){
    if(!record(job) || running(job) || job.kind==='model-inference') return;
    state.ready=false;
    if(state.busy) refreshPending=true;
    else void act('刷新环境',refresh);
  }
  async function check(){
    state.ready=false;
    const active=environment.value;
    if(active && managed(active) && compatible(active) && !current.value && !signal.aborted)
      state.ready=await models.checkDependencies(state.device);
  }
  async function refresh(){
    state.ready=false;
    state.snapshot=await models.getEnvironmentSnapshot();
    state.environmentRevision++;
    await check();
  }
  async function initialize(){
    state.busy='';
    await act('检查运行环境',async()=>{
      const [prefs,device,manager,jobs,profiles]=await Promise.allSettled([
        api.storage.get(CATALOG_STORAGE_KEY),api.settings.get('device'),api.storage.get(MANAGER_PREFERENCE_KEY),api.jobs.list(),models.getDependencyProfiles()
      ]);
      if(signal.aborted) return;
      for(const result of [prefs,device,manager,jobs,profiles]) if(result.status==='rejected') state.error=String(result.reason).slice(0,500);
      if(prefs.status==='fulfilled'){
        const data=prefs.value as {modelId?:string;configs?:unknown}|undefined;
        state.configs=sanitizeConfigurations(data?.configs);
        if(data?.modelId && MODEL_CATALOG.some(m=>m.id===data.modelId)) state.modelId=data.modelId;
      }
      if(device.status==='fulfilled' && device.value==='cuda') state.device='cuda';
      state.configs['real-cugan'].backend=state.device;
      if(manager.status==='fulfilled' && isEnvironmentManager(manager.value)) state.manager=manager.value;
      if(profiles.status==='fulfilled') state.profiles=profiles.value;
      if(jobs.status==='fulfilled'){
        const seen=new Set(state.jobs.map(j=>j.id));
        for(const job of jobs.value.slice(0,8).reverse()) if(!seen.has(job.id)) record(job);
      }
      await refresh();
    });
  }
  async function saveModel(id:string, change:Partial<ModelConfiguration>={}){
    const entry=MODEL_CATALOG.find(m=>m.id===id);
    if(!entry) return;
    const next=sanitizeConfiguration(entry,{...state.configs[id],...change});
    const configs=sanitizeConfigurations({...state.configs,[id]:next});
    await api.storage.set(CATALOG_STORAGE_KEY,{modelId:id,configs});
    if(signal.aborted) return;
    if(state.modelId!==id || config.value.assetId!==next.assetId) delete state.files.weights;
    state.configs=configs; state.modelId=id;
  }
  async function setDevice(device:Device){
    await api.settings.set('device',device);
    if(signal.aborted) return;
    state.device=device; state.configs['real-cugan'].backend=device; state.half=false;
    await check();
  }
  async function pick(kind:Kind){
    const file=await models.pickFile(kind);
    if(!file || signal.aborted) return;
    if(!file.id || file.kind!==kind) throw new Error('文件句柄类型错误');
    if(kind==='weights'){
      if(!/\.pth$/i.test(file.name)) throw new Error('请解压权重包后选择 .pth 文件');
      const scale=file.name.match(/(?:up|scale|x)([234])x?|([234])x/i);
      if(scale && Number(scale[1] || scale[2])!==state.scale) throw new Error('权重与放大倍率不匹配');
    }
    state.files[kind]=file;
  }
  let submitting=false;
  async function submit(payload:unknown){
    signal.throwIfAborted();
    if(payload!=null || submitting || blocked.value || state.busy!=='提交超分') throw new Error(blocked.value || '无效的超分请求');
    submitting=true;
    try {
      const {input,weights,output}=state.files;
      const job=await models.startInference({inputId:input!.id,weightsId:weights!.id,outputId:output!.id,
        options:createCuganOptions(state.device,state.scale,state.tile,state.half)});
      onJob(job);
      return job.id;
    } finally { submitting=false; }
  }
  function run(){return act('提交超分',async()=>{
    const response=await api.commands.execute(command);
    if(!response.accepted) throw new Error('未接受任务');
  })}
  function cancel(){const job=current.value;if(job) return act('取消任务',async()=>onJob(await models.cancel(job.id)));}
  function open(url:string){return act('打开链接',()=>api.system.openExternal(url))}
  function openPage(){return api.navigation.openRoute('/plugins/runtime/'+pluginId+'/main')}
  return {api,models,command,state,model,config,environment,current,supported,blocked,act,initialize,refresh,onJob,saveModel,setDevice,pick,submit,run,cancel,open,openPage};
}
export const workbenchKey:InjectionKey<ReturnType<typeof createWorkbench>>=Symbol('image-workbench');
export function useWorkbench(){return inject(workbenchKey)!;}
