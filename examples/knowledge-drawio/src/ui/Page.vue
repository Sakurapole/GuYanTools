<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue';
import {parseDrawio,addCell,editCell,removeCell} from '../format/drawio';
import type {Editor} from './page';
import {useWidget} from '@guyantools/plugin-sdk/vue';
const {store}=defineProps<{store:Editor}>();
const widget = useWidget();
const ready = ref(true);
const saved=store.saved;
const blank='<mxfile><diagram name="图表"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';
const source=ref(saved.value?.data.source ?? blank);
const graph=computed(()=>{
  try {const result=parseDrawio(source.value); if(result.nodes.length+result.edges.length<=64) return result;} catch {return null;}
  return null;
});
const problem=computed(()=>graph.value?'':'请检查未压缩的图表 XML，节点和连线合计不超过 64 个');
const shapes=computed(()=>graph.value?.nodes??[]);
const edges=computed(()=>graph.value?.edges??[]);
const cells=computed(()=>[...shapes.value,...edges.value]);
const selectedId=ref(saved.value?.settings.selectedId??'');
const active=computed(()=>cells.value.find(c=>c.id===selectedId.value)??cells.value[0]);
const selected=computed(()=>shapes.value.find(s=>s.id===active.value?.id));
const activeId=computed(()=>active.value?.id??'');
const dirty=computed(()=>source.value!==saved.value?.data.source||activeId.value!==saved.value?.settings.selectedId);
const snapshot=()=>({data:{source:source.value},settings:{selectedId:activeId.value}});
const error = ref('');
const saving = store.saving;
async function save() {
  if (saving.value || problem.value) return;
  error.value = '';
  try { await store.save(snapshot()); }
  catch { error.value = '保存失败，请检查私有存储权限后重试'; }
}
const name=ref('');
const to=ref('');
const targets=computed(()=>shapes.value.filter(n=>n.id!==activeId.value));
const target=computed(()=>targets.value.find(n=>n.id===to.value)??targets.value[0]);
function update(next:string){
  if(next.length>8192 || !graph.value) {error.value='图表 XML 不能超过 8192 字符';return false;}
  error.value='';source.value=next;return true;
}
function add(edge:boolean){
  if(!graph.value||cells.value.length>=64) return;
  const link=edge && selected.value && target.value?{from:activeId.value,to:target.value.id}:undefined;
  if(edge&&!link) return;
  const next=addCell(source.value,name.value.trim()||(edge?'':'节点 '+(shapes.value.length+1)),link);
  if(update(next.source)){selectedId.value=next.id;name.value='';}
}
function remove(){if(active.value && update(removeCell(source.value,activeId.value))) selectedId.value='';}
function resize(field:typeof dimensions[number],event:Event){
  try{update(editCell(source.value,activeId.value,field,String(numberValue(event,field))));}
  catch(cause){error.value=String(cause);}
}
const lines=computed(()=>edges.value.flatMap(e=>{
  const a=shapes.value.find(n=>n.id===e.source),b=shapes.value.find(n=>n.id===e.target);
  return a&&b?[{...e,x1:a.x+a.width/2,y1:a.y+a.height/2,x2:b.x+b.width/2,y2:b.y+b.height/2}]:[];
}));
const bounds=computed(()=>{
  const x=Math.min(0,...shapes.value.map(n=>n.x-15));
  const y=Math.min(0,...shapes.value.map(n=>n.y-15));
  return {x,y,width:Math.max(640,...shapes.value.map(n=>n.x+n.width+20))-x,height:Math.max(210,...shapes.value.map(n=>n.y+n.height+20))-y};
});
const dimensions = ['x','y','width','height'] as const;
function numberValue(event:Event,field:typeof dimensions[number]){
  const el=event.target as HTMLInputElement;
  const min=field==='x'||field==='y'?-10000:1;
  return Number.isFinite(el.valueAsNumber)?Math.max(min,Math.min(10000,el.valueAsNumber)):min;
}
onMounted(async()=>{
  await store.bindKnowledgeEditor(widget.knowledgeEditor);
  const next=saved.value;
  if(next){
    source.value=next.data.source;
    selectedId.value=next.settings.selectedId;
  }
  ready.value=true;
});
watch(ready, (value) => {
  if (value) void store.setDirty(dirty.value);
});
watch(dirty, (value) => {
  if (ready.value) void store.setDirty(value);
});
</script>
<template>
<main>
<header><div><h1>Drawio 图表编辑器</h1><p role="status">{{ saving ? '保存中…' : dirty ? '有未保存更改' : '已保存' }}</p></div>
<button type="button" class="primary" data-action-key="save" :disabled="saving || !!problem || !dirty" @click="save">保存图表</button></header>
<p v-if="problem || error" role="alert">{{ problem || error }}</p>
<div class="tools">
<label>新节点或连线名称<input type="text" maxlength="100" data-action-key="name" :value="name" @input="name=($event.target as HTMLInputElement).value" /></label>
<button type="button" data-action-key="add-node" :disabled="!graph||cells.length>=64" @click="add(false)">添加节点</button>
<label>连接到<select data-action-key="target" :value="target?.id??''" :disabled="!selected||!target" @change="to=($event.target as HTMLSelectElement).value"><option v-for="item in targets" :key="item.id" :value="item.id">{{item.label || item.id}}</option></select></label>
<button type="button" data-action-key="connect" :disabled="!selected||!target||cells.length>=64" @click="add(true)">添加连线</button>
</div>
<section class="stage"><svg :viewBox="[bounds.x,bounds.y,bounds.width,bounds.height].join(' ')" width="100%" height="260" role="img" aria-label="图表预览">
<g v-for="line in lines" :key="line.id" @click="selectedId=line.id">
<line :x1="line.x1" :y1="line.y1" :x2="line.x2" :y2="line.y2" :stroke="activeId===line.id?'#376bcc':'#8495af'" stroke-width="3" />
<text :x="(line.x1+line.x2)/2" :y="(line.y1+line.y2)/2-6">{{line.label}}</text>
</g>
<g v-for="node in shapes" :key="node.id" @click="selectedId=node.id">
<rect :x="node.x" :y="node.y" :width="node.width" :height="node.height" rx="8" fill="#739dee" style="fill-opacity:0.15" :stroke="activeId===node.id?'#376bcc':'#8495af'" stroke-width="2" />
<text :x="node.x+10" :y="node.y+node.height/2+5">{{node.label}}</text>
</g>
<text v-if="!cells.length" x="20" y="100">添加两个节点，再选择起点和终点创建连线</text>
</svg></section>
<div v-if="active" class="tools">
<label>选择节点或连线<select data-action-key="cell" :value="activeId" @change="selectedId=($event.target as HTMLSelectElement).value"><option v-for="item in cells" :key="item.id" :value="item.id">{{'source' in item ? '连线：' : '节点：'}}{{item.label||item.id}}</option></select></label>
<label>名称<input type="text" maxlength="100" data-action-key="label" :value="active.label" @input="update(editCell(source,activeId,'value',($event.target as HTMLInputElement).value))" /></label>
<button type="button" data-action-key="remove" @click="remove">删除选中</button>
</div>
<div v-if="selected" class="fields"><label v-for="(field,i) in dimensions" :key="field">{{ ['X 坐标','Y 坐标','宽度','高度'][i] }}<input type="number" :data-action-key="field" :min="i<2 ? -10000 : 1" max="10000" :value="selected[field]" @change="resize(field,$event)" /></label></div>
<label>Drawio XML · {{source.length}} / 8192<textarea data-action-key="xml" maxlength="8192" aria-label="Drawio XML" :value="source" @input="source=($event.target as HTMLTextAreaElement).value;error='' "></textarea></label>
</main>
</template>
