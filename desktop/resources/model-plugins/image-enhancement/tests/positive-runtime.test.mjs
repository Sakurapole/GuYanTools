import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {createPluginMock} from '../../../../../packages/plugin-sdk/dist/index.js';

const root=path.resolve('.');
const pluginId='guyantools.image-enhancement';
const {activate}=await import(pathToFileURL(path.join(root,'dist','worker.js')).href+'?positive='+Date.now());
const permissions=['ui.contribute','models.execute','jobs.manage','commands.execute','storage.self','settings.self','navigation.open'];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function eventually(check, timeout=5000){const start=Date.now();while(Date.now()-start<timeout){const value=check();if(value)return value;await wait(20);}throw new Error('Timed out waiting for Remote UI state');}
function text(node){return (node.text||'')+(node.children||[]).map(text).join('');}
function find(node,predicate){if(predicate(node))return node;for(const child of node.children||[]){const found=find(child,predicate);if(found)return found;}return undefined;}
function button(tree,label){return find(tree.root,node=>node.tag==='button'&&text(node)===label);}
function enabled(tree,label){const node=button(tree,label);return node && node.props?.disabled!==true;}
function click(mock,sessionId,tree,label,sequence){const node=button(tree,label);assert.ok(node,`button not found: ${label}`);const binding=node.events?.click;assert.ok(binding,`button not interactive: ${label}`);mock.dispatchRemote({type:'event',sessionId,nodeId:node.id,bindingId:binding,name:'click',sequence});}
function mount(mock,widgetId,sessionId){mock.dispatchRemote({type:'mount',version:1,pluginId,widgetId,instanceId:widgetId+'-instance',sessionId,width:1100,height:720,colSpan:12,rowSpan:12,theme:'light',locale:'zh',visible:true,interactive:true});}
function job(kind,input,status='completed'){return {id:kind+'-'+Math.random().toString(16).slice(2),pluginId,kind,status,progress:status==='completed'?1:0,input,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),currentStep:status==='completed'?'完成':'排队'};}

test('activates, mounts page:main and home, renders snapshots, and executes real model contracts',async t=>{
  const mock=createPluginMock({pluginId,permissions,storage:{'pooled.library.v1':{modelId:'real-cugan',configs:{}},'pooled.manager.v1':'venv'}});
  t.after(()=>mock.dispose());
  const calls={snapshot:0,check:[],pick:[],install:[],inference:[],routes:[],jobsList:0};
  const listeners=new Set();
  const env={id:'env-managed',label:'Image Lab 3.10',pythonPath:'C:/models/python.exe',version:'3.10.14',kind:'venv',manager:'venv',managed:true,active:true,prefix:'C:/models/env'};
  const snapshot=()=>({environments:[env],tools:[{kind:'python',path:env.pythonPath,version:env.version}],activeId:env.id,errors:[]});
  const emit=record=>{for(const listener of listeners)listener(record);};
  const models={...mock.api.models,
    getEnvironmentSnapshot:async()=>{calls.snapshot++;return snapshot();},
    checkDependencies:async device=>{calls.check.push(device);return true;},
    getDependencyProfiles:async()=>[{id:'cpu',label:'CPU / test',device:'cpu',packages:['torch==2.5.1'],indexUrl:'https://pypi.org/simple'}],
    pickFile:async kind=>{await wait(15);calls.pick.push(kind);return {id:'handle-'+kind,name:kind==='input'?'anime.png':kind==='weights'?'up2x.pth':'outputs',kind};},
    installDependencies:async(device,profileId)=>{calls.install.push([device,profileId]);const record=job('model-dependencies',{device,profileId});emit(record);return record;},
    startInference:async input=>{calls.inference.push(input);const record=job('model-inference',input,'queued');emit(record);return record;},
    cancel:async id=>{const record=job('model-inference',{id},'cancelled');emit(record);return record;},
    listPython:async()=>[env],
    inspectRuntime:async()=>({platform:'win32',architecture:'x64',environmentRoot:'C:/models',cacheRoot:'C:/cache',gpus:[],toolkits:[],warnings:[],driverCudaMax:'unknown'}),
    listPackages:async()=>[],checkPackages:async()=>({ok:true,details:'test ok'}),exportPackages:async()=> 'name==version',
    clearActiveEnvironment:async()=>undefined,selectEnvironment:async()=>env,importEnvironment:async()=>null,createManagedEnvironment:async input=>job('model-environment-create',input),removeEnvironment:async id=>job('model-environment-remove',{id}),changePackages:async input=>job('model-packages',input),
  };
  mock.api.models=models;
  mock.api.jobs={...mock.api.jobs,list:async()=>{calls.jobsList++;return [];},onEvent(listener){listeners.add(listener);return()=>listeners.delete(listener);},create:async()=>job('plugin',{}) ,get:async()=>job('plugin',{}),update:async()=>job('plugin',{}),cancel:async()=>job('plugin',{},'cancelled'),retry:async()=>job('plugin',{})};
  mock.api.navigation.openRoute=async route=>{calls.routes.push(route);};
  const controller=new AbortController();
  await activate(mock.api,await mock.api.getContext(),controller.signal);
  await eventually(()=>calls.snapshot>0);

  const page='page-session';mount(mock,'page:main',page);
  const pageTree=await eventually(()=>mock.remoteTree(page));
  assert.match(text(pageTree.root),/AI 图像处理/);
  assert.match(text(pageTree.root),/模型库/);
  assert.match(text(pageTree.root),/运行环境/);

  const home='home-session';mount(mock,'home',home);
  const homeTree=await eventually(()=>mock.remoteTree(home));
  assert.match(text(homeTree.root),/AI 图像处理/);
  assert.ok(button(homeTree,'打开工作台'));
  click(mock,home,homeTree,'打开工作台',1);
  await eventually(()=>calls.routes.includes('/plugins/runtime/guyantools.image-enhancement/main'));

  click(mock,page,pageTree,'运行环境',2);
  let tree=await eventually(()=>{const next=mock.remoteTree(page);return next&&text(next.root).includes('Python 环境')?next:undefined;});
  assert.match(text(tree.root),/Image Lab 3.10/);
  click(mock,page,tree,'安装推理依赖',3);
  await eventually(()=>calls.install.length===1);
  assert.deepEqual(calls.install[0],['cpu','cpu']);

  click(mock,page,tree,'工作台',4);
  tree=await eventually(()=>{const next=mock.remoteTree(page);return next&&text(next.root).includes('处理素材')?next:undefined;});
  for(const [index,label] of ['选择输入图片','选择模型权重','选择输出目录'].entries()){
    click(mock,page,tree,label,5+index);
    tree=await eventually(()=>{const next=mock.remoteTree(page);return calls.pick.length===index+1 && next && enabled(next,label)?next:undefined;});
  }
  click(mock,page,tree,'开始处理',8);
  await eventually(()=>calls.inference.length===1);
  assert.deepEqual(calls.inference[0],{inputId:'handle-input',weightsId:'handle-weights',outputId:'handle-output',options:{scale:2,tile:2,device:'cpu',half:false}});
  assert.ok(mock.calls.some(call=>call.operation==='commands.register'));
  assert.ok(mock.calls.some(call=>call.operation==='storage.get'));
  assert.ok(mock.calls.some(call=>call.operation==='settings.get'));
  assert.ok(calls.jobsList>0);
  controller.abort();
  await wait(30);
  assert.equal(controller.signal.aborted,true);
});

test('keeps the full catalog data instead of a demo subset',async()=>{
  const catalog=JSON.parse(await readFile(path.join(root,'src','model_catalog.json'),'utf8'));
  assert.equal(catalog.length,20);
  assert.ok(catalog.some(item=>item.id==='qwen-image-2512'));
  assert.ok(catalog.some(item=>item.id==='real-esrgan-x4'));
});
