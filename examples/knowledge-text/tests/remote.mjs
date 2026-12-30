import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { validatePlugin } from '@guyantools/plugin-cli';
import { createPluginMock } from '@guyantools/plugin-sdk';

const manifest = await validatePlugin();
const [widget] = manifest.contributes.widgets;
const [page] = manifest.contributes.pages;
const worker = await readFile(manifest.entry.worker);
const bundle = JSON.parse(await readFile('dist/worker.bundle.json', 'utf8'));
export async function checkBundle(id) {
  assert.equal(manifest.runtime, 'worker');
  assert.equal(manifest.workerRuntime, 'pooled');
  assert.equal(manifest.executionApiVersion, 1);
  assert.deepEqual(manifest.entry, {worker:'dist/worker.js'});
 assert.deepEqual(Object.keys(manifest.contributes).sort(), ['knowledgeEditors','pages','widgets']);
 assert.deepEqual(manifest.contributes.knowledgeEditors.map(editor=>editor.id), ['text']);
  assert.deepEqual([page.id, widget.pageId, widget.id, widget.render, widget.remoteUiVersion], ['editor','editor',id,'remote',1]);
  assert.deepEqual(bundle.widgets, {[id]:widget.entry});
  assert.equal(bundle.workerSha256,createHash('sha256').update(worker).digest('hex'));
  assert.deepEqual((await readdir('dist')).sort(),['guyantools.plugin.json','worker.bundle.json','worker.js']);
   const forbidden = new RegExp([['window','pluginAPI'].join('.'), ['<','iframe'].join(''), ['worker','html'].join('.')].join('|'), 'i');
  assert.doesNotMatch(worker.toString(), forbidden);
}
const flatten = node => node ? [node,...(node.children ?? []).flatMap(flatten)] : [];

const b64 = text => Buffer.from(text, 'utf8').toString('base64');

export async function start(t, storage = {}, knowledge) {
  const {activate} = await import('data:text/javascript;base64,'+ worker.toString('base64'));
  const mock = createPluginMock({pluginId:manifest.id, permissions:manifest.permissions, storage});
  const knowledgeCalls = [];
  if (knowledge) {
    mock.api.knowledgeEditor.forSession = () => ({
      getDocumentContext: async () => ({ pageHandle: 'page', assetHandle: 'asset', formatId: knowledge.formatId ?? 'text', fileName: knowledge.fileName, mimeType: knowledge.mimeType, readOnly: false, currentVersion: knowledge.version ?? 1 }),
      getAssetMetadata: async () => ({ assetHandle: 'asset', fileName: knowledge.fileName, mimeType: knowledge.mimeType, extension: '.txt', sizeBytes: Buffer.byteLength(knowledge.content), hash: 'hash', version: knowledge.version ?? 1 }),
      readWorkingAsset: async () => ({ bytesBase64: b64(knowledge.content), fileName: knowledge.fileName, mimeType: knowledge.mimeType, version: knowledge.version ?? 1 }),
      saveWorkingAsset: async input => { knowledgeCalls.push(['saveWorkingAsset', input]); knowledge.content = Buffer.from(input.bytesBase64, 'base64').toString('utf8'); knowledge.version = (knowledge.version ?? 1) + 1; return { assetHandle: 'asset', version: knowledge.version, hash: 'next' }; },
      saveDerivedContent: async input => { knowledgeCalls.push(['saveDerivedContent', input]); },
      exportFile: async input => { knowledgeCalls.push(['exportFile', input]); return input.fileName; },
      setDirty: async dirty => { knowledgeCalls.push(['setDirty', dirty]); },
      setReady: async input => { knowledgeCalls.push(['setReady', input]); },
      onLibraryImport: () => () => {},
    });
  }
  const controller = new AbortController();
  t.after(()=>{controller.abort();mock.dispose()});
  await activate(mock.api,{...await mock.api.getContext(),runtime:manifest.runtime},controller.signal);
  assert.equal(mock.calls.filter(call=>call.operation==='worker.ready').length,1);

  async function mount(sessionId, widgetId) {
    const isPage = widgetId.startsWith('page:');
    mock.dispatchRemote({type:'mount',version:1,pluginId:manifest.id, sessionId, instanceId:sessionId, widgetId, width:isPage?860:270,height:isPage?600:160,colSpan:3,rowSpan:2,visible:true,interactive:true,theme:'light',locale:'zh', ...(knowledge && isPage ? { knowledgeEditor: { editorSessionToken: 'token-1', knowledgePageId: 'page', assetId: 'asset', editorId: 'text', formatId: knowledge.formatId ?? 'text' } } : {})});
    // The SDK applies and validates every snapshot and patch and acknowledges its revision.
    const tree = () => mock.remoteTree(sessionId);
    const nodes = () => flatten(tree()?.root);
    const text = () => nodes().map(node=>node.text ?? '').join('');
    const find = key => nodes().find(node=>node.props?.['data-action-key']===key);
    async function wait(predicate) {
      for(let i=0;i<200;i++) { if(predicate())return; await delay(10); }
      assert.fail(sessionId+' timed out: '+predicate+'; '+text());
    }
    await wait(()=>tree()?.revision===1);
    assert.ok(tree().css.length);
    assert.ok(nodes().some(node=>node.tag===(isPage?'main':'article')));
    let sequence=0;
    const send=(key,name,value)=>{
      const node=find(key);
      assert.ok(node?.events?.[name], 'Missing '+name+' on '+key);
      assert.ok(!node.props?.disabled, 'Disabled '+key);
      mock.dispatchRemote({type:'event',sessionId,sequence:++sequence,nodeId:node.id,bindingId:node.events[name],name,...(value!==undefined && {value})});
    };
    return {nodes,text,find,wait,click:key=>send(key,'click'),input:(key,value)=>send(key,'input',value),change:(key,value)=>send(key,'change',value),value:key=>find(key)?.props?.value};
  }
  const card = await mount('card',widget.id);
  const editor = await mount('page','page:'+page.id);
  return {card,editor,mock,knowledgeCalls,async reopen(){
    mock.dispatchRemote({type:'dispose',sessionId:'page'});
    mock.dispatchRemote({type:'dispose',sessionId:'card'});
    controller.abort();
    const copy={};
    for(const key of await mock.api.storage.keys()) copy[key]=await mock.api.storage.get(key);
    return start(t,copy);
  }};
}
