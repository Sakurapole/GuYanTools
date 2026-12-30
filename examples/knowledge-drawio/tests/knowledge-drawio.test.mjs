import assert from 'node:assert/strict';
import test from 'node:test';
import {checkBundle, start} from './remote.mjs';

test('validates the pooled package and SHA-256',()=>checkBundle('drawio-summary'));
test('creates and edits nodes, adds an edge, syncs the card and reopens XML',async t=>{
 const {editor:p,card,mock,reopen}=await start(t);
 assert.equal(p.find('xml').tag,'textarea');
 p.input('name','收件');p.click('add-node');
 await p.wait(()=>p.value('label')==='收件');
 const first=p.value('cell');
 p.change('x','96');p.change('width','180');
 await p.wait(()=>p.nodes().some(n=>n.tag==='rect' && n.props.x===96 && n.props.width===180));
 p.input('name','归档');p.click('add-node');
 await p.wait(()=>p.value('label')==='归档');
 const second=p.value('cell');
 assert.equal(p.find('cell').tag,'select');
 p.change('cell',first);
 await p.wait(()=>p.value('target')===second);
 p.change('target',second);p.input('label','A & <审批>');
 p.input('name','通过');p.click('connect');
 await p.wait(()=>p.nodes().some(n=>n.tag==='line'));
 p.input('label','已通过');
 await p.wait(()=>p.value('xml').includes('已通过'));
 const xml=p.value('xml');
 assert.match(xml,/A &amp; &lt;审批&gt;/);
 assert.ok(xml.includes('source="'+first+'" target="'+second+'"'));
 assert.match(card.text(),/暂无/);
 p.click('save');
 await card.wait(()=>card.text().includes('A & <审批>')&&card.text().includes('已通过'));
 assert.equal((await mock.api.storage.get('diagram')).source,xml);
 card.click('details');await card.wait(()=>card.text().includes('2 个节点 · 1 条连线'));
 const next=await reopen();
 assert.equal(next.editor.value('xml'),xml);
 assert.equal(next.editor.value('label'),'已通过');
 assert.match(next.card.text(),/归档/);
 next.editor.change('cell',second);
 await next.editor.wait(()=>next.editor.value('label')==='归档');
 next.editor.click('remove');
 await next.editor.wait(()=>!next.editor.value('xml').includes('归档'));
 assert.ok(!next.editor.nodes().some(n=>n.tag==='line'));
});

test('rejects invalid XML and preserves foreign attributes while editing pasted source',async t=>{
 const {editor:p,card}=await start(t);
 const xml='<mxGraphModel><root><mxCell id="0"/><mxCell id="a" vertex="1" custom="keep" value="导入"><mxGeometry x="30"/></mxCell></root></mxGraphModel>';
 p.input('xml',xml.slice(0,-3));await p.wait(()=>p.find('save').props.disabled);
 p.input('xml',xml);await p.wait(()=>p.value('label')==='导入');
 p.input('label',"user's label");await p.wait(()=>p.value('xml').includes('user&#39;s label'));
 assert.match(p.value('xml'),/custom="keep"/);
 p.click('save');await card.wait(()=>card.text().includes("user's label"));
});

test('uses the scoped Knowledge asset adapter when a session is mounted',async t=>{
 const knowledge={fileName:'diagram.drawio',mimeType:'application/vnd.jgraph.mxfile',content:'<mxfile><diagram name="图表"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>',version:1};
 const {editor:p,knowledgeCalls}=await start(t,{},knowledge);
 await p.wait(()=>p.find('xml').tag==='textarea');
 p.click('add-node');
 p.click('save');
 await p.wait(()=>knowledgeCalls.some(([name])=>name==='saveWorkingAsset'));
 assert.ok(knowledgeCalls.some(([name])=>name==='saveDerivedContent'));
});
