/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS integration runner. */
// Exercises the legacy refusal path; it does not claim to test a migrated editor or actual saves.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {launch,start}=require('./benchmark-shell.cjs');
const {createLegacyMusicFixture}=require('./fixtures/music-legacy/index.cjs');
const group='legacy-surfaces';
const root=path.resolve(__dirname,'../../../examples');
const manifestFile='guyantools.plugin.json';
async function check(electron){
  const {app}=electron;
  const profile=process.env.GT_BENCH_ROOT;
  assert(!app.isPackaged&&process.env.GT_BENCH_GROUP===group);
  const {invoke,delay}=await start(electron,profile);
  const created=[];app.on('web-contents-created',(_,contents)=>created.push(contents.id));
  assert.equal((await invoke('getHostSummary')).sharedRuntimeOnly,true);
  const bounds={x:0,y:0,width:640,height:480};
  for(const name of ['knowledge-text','knowledge-drawio','knowledge-excalidraw']){
    const manifest=JSON.parse(fs.readFileSync(path.join(root,name,manifestFile),'utf8'));
    const directory=path.join(profile,name);
    fs.mkdirSync(path.join(directory,'dist'),{recursive:true});
    // Real manifest, inert entries: legacy executable content must never be loaded.
    fs.writeFileSync(path.join(directory,manifestFile),JSON.stringify(manifest));
    for(const entry of Object.values(manifest.entry)){
      assert(/^dist\/[a-z.]+\.html$/.test(entry));
      fs.writeFileSync(path.join(directory,entry),'<!doctype html><title>legacy not executable</title>');
    }
    const {id}=manifest;
    await invoke('registerLocalPlugin',directory,manifest.permissions);
    if(manifest.entry.worker)await assert.rejects(invoke('enablePlugin',id),/RUNTIME_INCOMPATIBLE/);
    else await invoke('enablePlugin',id);
    const [editor]=manifest.contributes.knowledgeEditors;
    await assert.rejects(invoke('mountKnowledgeEditor',{pluginId:id,pageId:editor.pageId,editorId:editor.id,formatId:editor.formats[0].id,assetId:'unused',bounds}),/RUNTIME_INCOMPATIBLE/);
    await assert.rejects(invoke('mountRemotePage',{pluginId:id,pageId:editor.pageId,width:640,height:480}));
    if(!manifest.entry.worker)await assert.rejects(invoke('mountPage',id,editor.pageId,bounds),/RUNTIME_INCOMPATIBLE/);
    await invoke('disablePlugin',id);
    assert.equal(created.length,0,name+' created a document');
  }
  const legacy=createLegacyMusicFixture(path.join(root,'music-player','dist'),profile);
  await invoke('registerLocalPlugin',legacy.root,legacy.manifest.permissions);
  await assert.rejects(invoke('mountWidget',{pluginId:legacy.manifest.id,widgetId:legacy.widget.id,instanceId:'legacy',...bounds,colSpan:3,rowSpan:2}),/RUNTIME_INCOMPATIBLE/);
  await delay(100);
  assert.equal(created.length,0);
  fs.writeFileSync(path.join(profile,'passed'),'ok',{flag:'wx'});
}
if(!process.versions.electron){launch(__filename,group);console.log('SURFACES PASS: 3 legacy editors and custom HTML card refused; 0 new WebContents');}
else{const electron=require('electron');check(electron).then(()=>electron.app.quit()).catch(err=>{console.error('SURFACES FAILED',err);electron.app.exit(1)});}
