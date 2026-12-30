/* eslint-disable @typescript-eslint/no-require-imports -- Node launcher and Electron main share the fixture. */
// Run after build:app and the example builds. No experimental per-profile trust overrides.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {once}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const {launch,start}=require('./benchmark-shell.cjs');
const {isSlot}=require('./pool-fixture/observe.cjs');
const desktop=path.resolve(__dirname,'../..');
const group='all-plugins-electron';
const file='guyantools.plugin.json';
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
function discover(){
 const approvals=json(path.join(desktop,'src/main/plugin-host/execution/approved_workers.json'));
 const targets=new Map();
 const roots=[['builtin','resources/knowledge-plugins'],['builtin','resources/model-plugins'],['local','../examples']];
 for(const [source,folder] of roots){
   const base=path.resolve(desktop,folder);
   for(const entry of fs.readdirSync(base,{withFileTypes:true})){
     const root=path.join(base,entry.name);
     if(!entry.isDirectory()||!fs.existsSync(path.join(root,file)))continue;
     const manifest=json(path.join(root,file));const {id}=manifest;
     const built=json(path.join(root,'dist',file));
     assert.equal(manifest.runtime,'worker',id);assert.equal(manifest.workerRuntime,'pooled',id);
     assert.equal(manifest.executionApiVersion,1);assert.deepEqual(manifest.entry,{worker:'dist/worker.js'});
     assert.equal(manifest.contributes.knowledgeEditors,undefined);
     for(const key of ['id','version','entry','permissions','workerRuntime','executionApiVersion','contributes'])assert.deepEqual(built[key],manifest[key],id+' '+key);
     const sha256=createHash('sha256').update(fs.readFileSync(path.join(root,manifest.entry.worker))).digest('hex');
     assert.equal(sha256,json(path.join(root,'dist/worker.bundle.json')).workerSha256,id);
     const copy=targets.get(id);
     if(copy){
       assert.equal(copy.source,'builtin');assert.equal(source,'local');assert.equal(copy.sha256,sha256);
       assert.deepEqual(copy.manifest,manifest,id+' source differs from bundled copy');continue;
     }
     const approval=approvals.find(a=>a.source===source&&a.pluginId===id&&a.sha256===sha256);
     assert(approval,'Missing approved '+source+' digest: '+id+' '+sha256);
     targets.set(id,{id,source,manifest,root,sha256,cohort:approval.cohort});
   }
 }
 assert.deepEqual([...targets.keys()].sort(),approvals.map(p=>p.pluginId).sort());
 assert(targets.size>=7);return [...targets.values()];
}
async function check(electron){
 const {app,webContents}=electron;
 const profile=process.env.GT_BENCH_ROOT;
 assert(!app.isPackaged&&process.env.GT_BENCH_GROUP===group&&profile===process.env.GUYANTOOLS_USER_DATA);
 // Start the real desktop shell before any await. The shell registers the app:// scheme
 // synchronously during main-process construction, which must happen before Electron
 // reaches ready; dynamic SDK import/discovery may yield the event loop.
 const {win,invoke,run,until,delay}=await start(electron,profile);
 const targets=discover();
 const {applyRemoteFrame}=await import('@guyantools/plugin-sdk');
 assert(!fs.existsSync(path.join(profile,'approved-cohorts.json')));
 const created=[];app.on('web-contents-created',(_,contents)=>created.push(contents));
 const ids=targets.map(t=>t.id);
 const metrics=async()=> (await invoke('listPluginRuntimeMetrics')).filter(r=>ids.includes(r.pluginId));
 const records=await invoke('listPlugins');
 for(const {source,root,manifest,id} of targets){
   let record;
   if(source==='builtin'){
     record=records.find(r=>r.manifest.id===id);assert(record,'not installed at startup: '+id);
     assert.equal(record.installSource.type,'builtin',id);
     if(record.enabled)await invoke('disablePlugin',id);
   }else{
     const dest=path.join(profile,'packages',id);
     fs.cpSync(path.join(root,'dist'),path.join(dest,'dist'),{recursive:true});
     fs.copyFileSync(path.join(root,file),path.join(dest,file));
     record=await invoke('registerLocalPlugin',dest,[]);
     assert.equal(record.installSource.type,'local');assert.deepEqual(record.approvedPermissions,[]);
   }
   assert.equal(record.manifest.id,id);assert.deepEqual(record.manifest.entry,manifest.entry);
   const approved=await invoke('approvePermissions',id,manifest.permissions);
   assert.deepEqual([...approved.approvedPermissions].sort(),[...manifest.permissions].sort());
   assert.equal((await invoke('enablePlugin',id)).status,'enabled');
 }
 const idle=await metrics();assert.equal(idle.length,targets.length);assert(idle.every(row=>row.runtimeCount===0));
 const contributions=await invoke('listContributions'); const pages=await invoke('listPages');
 const cards=[];
 for(const {id,manifest} of targets){
    assert.deepEqual(pages.filter(p=>p.pluginId===id).map(p=>p.pageId).sort(),manifest.contributes.pages.map(p=>p.id).sort());
    for(const kind of ['commands','widgets'])assert.deepEqual(contributions[kind].filter(item=>item.pluginId===id).map(item=>item.contribution.id).sort(),(manifest.contributes[kind]??[]).map(item=>item.id).sort());
    for(const widget of manifest.contributes.widgets)cards.push({id,widget});
 }
 const mounted=[];
 await run(()=>{const frames=[];const off=window.pluginHostApi.onRemoteWidgetFrame(f=>frames.push(f));window.__pages={frames,off}});
 for(const {id,manifest} of targets){
   for(const page of manifest.contributes.pages){
     const session=await invoke('mountRemotePage',{pluginId:id,pageId:page.id,width:960,height:620});
     mounted.push({id,session});
   }
 }
 const trees=new Map();
 await until(async()=>{
   for(const f of await run(()=>window.__pages.frames.splice(0))){
     const owner=mounted.find(row=>row.session===f.sessionId);if(!owner||f.type==='connection')continue;
     assert.notEqual(f.type,'error',owner.id+': '+f.message);
     const tree=applyRemoteFrame(trees.get(f.sessionId),f);
     assert(tree.root);trees.set(f.sessionId,tree);
     await invoke('sendRemoteWidget',{type:'ack',sessionId:f.sessionId,revision:tree.revision});
   }
   return trees.size===mounted.length;
 },'every page snapshot and ACK');
 const running=await metrics();assert(running.every(r=>r.runtimeCount===1&&r.remoteSessionCount===1));
 const cohorts=new Set(targets.map(t=>t.cohort));
 const slots=running.map(r=>r.pool.contexts[0].slotId);assert.equal(new Set(slots).size,cohorts.size);
 for(const {id,cohort} of targets){
   const own=running.find(r=>r.pluginId===id).pool.contexts[0].slotId;
   for(const other of targets)assert.equal(running.find(r=>r.pluginId===other.id).pool.contexts[0].slotId===own,other.cohort===cohort);
 }
 console.log('ALL_PLUGINS pages',trees.size,'active',running.length,'slots',cohorts.size);
 for(const {session} of mounted)await invoke('sendRemoteWidget',{type:'dispose',sessionId:session});
 await run(()=>{window.__pages.off();delete window.__pages});
 // Create the current layout directly through typed production APIs, not the legacy import path.
 const instances=await run(async cards=>{
    const api=window.homeLayoutApi;
    const layout=await api.getHomeLayout();
    const category=layout.categories[0]??await api.createCategory({id:'plugin-e2e',label:'Home',icon:'home',sortOrder:0});
    const result=[];let row=1;
    for(const [i,{id,widget}] of cards.entries()){
      const size=widget.size??widget.responsiveSizes?.standard??{colSpan:4,rowSpan:2};
      const instanceId='pool-widget-'+i;
      const saved=await api.createWidget({id:instanceId,categoryId:category.id,label:widget.title,sourceType:'plugin',widgetType:'plugin',widgetConfig:{pluginId:id,widgetId:widget.id,layout:widget.layout},col:1,row,...size,preferredCol:1,preferredRow:row,priority:i+1,color:'#357870',hidden:false});
      result.push(saved.id);row+=size.rowSpan;
    }
    return result;
 },cards);
 assert.equal(new Set(instances).size,cards.length);
 const savedHome=await run(()=>window.homeLayoutApi.getHomeLayout());
 const savedPluginWidgets=savedHome.categories.flatMap(c=>c.widgets).filter(w=>instances.includes(w.id));
 assert.equal(savedPluginWidgets.length,instances.length);
 for(const widget of savedPluginWidgets){ assert.equal(widget.sourceType,'plugin'); assert.equal(widget.widgetType,'plugin'); assert(widget.widgetConfig?.pluginId&&widget.widgetConfig?.widgetId); }
 win.webContents.setZoomFactor(0.4);
 const loaded=once(win.webContents,'did-finish-load');win.webContents.reload();await loaded;
 await until(()=>run(()=>!!document.querySelector('.comp-area')&&!document.hidden),'home reload');
 const remote=cards.filter(({widget})=>widget.render==='remote');
 await until(async()=>{
   const rows=await metrics();
   const missing=remote.filter(({id})=>!rows.find(r=>r.pluginId===id)?.remoteSessionCount);
   if(!missing.length)return true;
   await run(()=>{
     const wall=document.querySelector('.current-page .infinite-wall');
     if(wall){
       const bounds=wall.getBoundingClientRect();
       const cards=[...wall.querySelectorAll('.remote-plugin-widget')];
       const below=cards.some(el=>el.getBoundingClientRect().bottom>bounds.bottom);
       wall.dispatchEvent(new WheelEvent('wheel',{cancelable:true,deltaY:below?wall.clientHeight/2:-wall.clientHeight/2}));
       return;
     }
     const vp=document.querySelector('.comp-area-viewport')?.shadowRoot?.querySelector('[part=viewport]');
     if(vp)vp.scrollTop=vp.scrollTop+vp.clientHeight>=vp.scrollHeight-1?0:vp.scrollTop+vp.clientHeight/2;
   });
   return false;
 },'six real Remote UI cards in the Home grid');
 await until(()=>run(total=>[...document.querySelectorAll('.remote-plugin-widget')].filter(el=>el.shadowRoot?.textContent?.trim()&&el.getAttribute('aria-busy')==='false').length===total,remote.length),'all Remote UI Shadow DOM roots');
 const hello='guyantools.hello-plugin';assert((await invoke('executePluginCommand',hello,hello+'.greet',{count:1})).accepted);
 const state=await metrics();
 for(const {id} of remote)assert(state.find(row=>row.pluginId===id)?.remoteSessions?.some(s=>s.snapshots>0),id+' card has no committed snapshot');
 for(const key of instances)await run(key=>window.homeLayoutApi.deleteWidget(key),key);
 const cleanupLoad=once(win.webContents,'did-finish-load');win.webContents.reload();await cleanupLoad;
 await until(()=>run(()=>document.querySelectorAll('.remote-plugin-widget').length===0),'home card cleanup');
 for(const id of ids){
   const record=await invoke('disablePlugin',id);assert.equal(record.status,'disabled');
   const after=await invoke('listContributions');for(const k of ['pages','commands','widgets'])assert(!after[k].some(row=>row.pluginId===id));
 }
 await delay(100);
 assert((await metrics()).every(r=>!r.runtimeCount&&!r.remoteSessionCount&&!r.activePlayback&&!r.pool?.queue?.length));
 for(const {id,source} of targets)if(source==='local')await invoke('uninstallPlugin',id);
 const remaining=await invoke('listPlugins');
 assert(targets.filter(t=>t.source==='local').every(t=>!remaining.some(r=>r.manifest.id===t.id)));
 assert.equal(created.length,cohorts.size,'Unexpected transient or dedicated view');
 assert(created.every(w=>!w.isDestroyed()&&isSlot(w.getURL())));
 assert.equal(webContents.getAllWebContents().filter(w=>!w.isDestroyed()&&isSlot(w.getURL())).length,cohorts.size);
 console.log('ALL_PLUGINS_EXECUTION',JSON.stringify({ids,pages:trees.size,cards:cards.length,remote:remote.length,pooledWebContents:created.length,dedicatedViews:0,activeAfterDisable:0}));
 fs.writeFileSync(path.join(profile,'passed'),'ok',{flag:'wx'});
}
if(!process.versions.electron){launch(__filename,group);console.log('ALL_PLUGINS PASS: isolated profile removed');}
else{const electron=require('electron');check(electron).then(()=>electron.app.quit()).catch(error=>{console.error('ALL_PLUGINS_FAILED',error);electron.app.exit(1)});}
