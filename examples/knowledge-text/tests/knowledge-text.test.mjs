import assert from 'node:assert/strict';
import test from 'node:test';
import {checkBundle, start} from './remote.mjs';

test('validates the pooled package and SHA-256',async()=>checkBundle('text-summary'));
test('edits UTF-8 text, retries a denied save, syncs the mounted card and reloads settings',async t=>{
  const {editor:p,card,mock,reopen}=await start(t);
  assert.equal(p.find('content').tag,'textarea');
  assert.equal(p.value('content'),'');
  p.input('filename','无效.png');
  await p.wait(()=>p.find('save').props.disabled);
  const content='知识 & <示例>\n下一行 🎨';
  p.input('filename','复盘.md');
  p.input('content',content);
  p.click('wrap');
  await p.wait(()=>p.value('content')===content && !p.find('save').props.disabled);
  mock.setPermission('storage.self',false);
  p.click('save');
  await p.wait(()=>p.text().includes('保存失败'));
  assert.match(card.text(),/暂无/);
  mock.setPermission('storage.self',true);
  p.click('save');
  await card.wait(()=>card.text().includes('复盘.md') && card.text().includes(content));
  assert.equal((await mock.api.storage.get('draft')).content,content);
  assert.deepEqual(await mock.api.storage.get('settings'),{wrap:false});
  card.click('details');
  await card.wait(()=>card.text().includes('2 行'));
  p.input('content','未保存');
  await p.wait(()=>p.value('content')==='未保存');
  const next=await reopen();
  assert.equal(next.editor.value('filename'),'复盘.md');
  assert.equal(next.editor.value('content'),content);
  assert.match(next.editor.text(),/开启自动换行/);
  assert.ok(next.card.text().includes(content));
});

test('uses the scoped Knowledge asset adapter when a session is mounted',async t=>{
 const knowledge={fileName:'note.txt',mimeType:'text/plain',content:'来自 Knowledge',version:1};
 const {editor:p,knowledgeCalls}=await start(t,{},knowledge);
 await p.wait(()=>p.find('content').tag==='textarea');
 p.input('content','已保存到工作资产');
 p.click('save');
 await p.wait(()=>knowledgeCalls.some(([name])=>name==='saveWorkingAsset'));
 assert.ok(knowledgeCalls.some(([name])=>name==='saveDerivedContent'));
});
