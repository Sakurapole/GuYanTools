import assert from 'node:assert/strict';
import test from 'node:test';
import {checkBundle, start} from './remote.mjs';

test('validates the pooled package and SHA-256',()=>checkBundle('excalidraw-summary'));
test('edits geometry, color and text, deletes a shape and reopens the selected element',async t=>{
  const {editor:p,card,mock,reopen}=await start(t);
  assert.equal(p.find('json').tag,'textarea');
  p.click('add-rectangle');await p.wait(()=>p.find('label'));
  p.input('label','设计 <A>');p.change('x','51');p.change('y','60');p.change('width','184');p.change('height','90');p.change('color','#0f946e');
  await p.wait(()=>p.nodes().some(n=>n.tag==='rect' && n.props.width===184 && n.props.height===90 && n.props.stroke==='#0f946e'));
  const first=p.value('element');
  p.click('add-ellipse');await p.wait(()=>p.nodes().some(n=>n.tag==='rect' && n.props.rx===77.5));
  p.input('label','审核');p.click('add-text');await p.wait(()=>p.text().includes('3 个元素'));
  p.input('label','备注');await p.wait(()=>p.value('label')==='备注');
  p.click('remove');await p.wait(()=>p.text().includes('2 个元素'));
  p.change('element',first);await p.wait(()=>p.value('label')==='设计 <A>');
  assert.equal(p.value('color'),'#0f946e');
  assert.equal(p.find('color').tag,'select');
  assert.match(card.text(),/暂无/);
  p.click('save');await card.wait(()=>card.text().includes('设计 <A> · 审核'));
  const doc=(await mock.api.storage.get('drawing')).document;
  assert.deepEqual(doc.elements.map(({x,y,type,text})=>[x,y,type,text]),[[51,60,'rectangle','设计 <A>'],[230,25,'ellipse','审核']]);
  assert.deepEqual((await mock.api.storage.get('settings')),{selectedId:first});
  card.click('details');await card.wait(()=>card.text().includes('2 个元素'));
  const next=await reopen();
  assert.deepEqual(JSON.parse(next.editor.value('json')),doc);
  assert.equal(next.editor.value('element'),first);
  assert.equal(next.editor.value('label'),'设计 <A>');
  assert.match(next.card.text(),/审核/);
});

test('rejects broken JSON, then keeps document and element extensions through edits',async t=>{
  const {editor:p,card,mock}=await start(t);
  p.input('json','{');await p.wait(()=>p.find('save').props.disabled);
  p.input('json',JSON.stringify({custom:'keep',elements:[{id:'note',type:'text',text:'旧标题',meta:{a:1}}]}));
  await p.wait(()=>p.value('label')==='旧标题');
  p.input('label','新标题');await p.wait(()=>p.value('json').includes('新标题'));
  p.click('save');await card.wait(()=>card.text().includes('新标题'));
  const {document:doc}=await mock.api.storage.get('drawing');
  assert.equal(doc.custom,'keep');assert.deepEqual(doc.elements[0].meta,{a:1});
});

test('uses the scoped Knowledge asset adapter when a session is mounted',async t=>{
 const knowledge={fileName:'drawing.excalidraw',mimeType:'application/vnd.excalidraw+json',content:'{"elements":[]}',version:1};
 const {editor:p,knowledgeCalls}=await start(t,{},knowledge);
 await p.wait(()=>p.find('json').tag==='textarea');
 p.click('add-rectangle');
 p.click('save');
 await p.wait(()=>knowledgeCalls.some(([name])=>name==='saveWorkingAsset'));
 assert.ok(knowledgeCalls.some(([name])=>name==='saveDerivedContent'));
});
