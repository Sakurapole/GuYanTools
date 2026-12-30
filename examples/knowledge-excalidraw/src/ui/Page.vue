<script setup lang="ts">
import {computed, onMounted, ref, watch} from 'vue';
import {parse,type Element as Shape} from '../format/excalidraw';
import type {Editor} from './page';
import {useWidget} from '@guyantools/plugin-sdk/vue';
const {store}=defineProps<{store:Editor}>();
const widget = useWidget();
const ready = ref(true);
const saved=store.saved;
const blank=parse('{"elements":[]}');
const source=ref(JSON.stringify(saved.value?.data.document??blank));
const kinds = {rectangle:'矩形',ellipse:'椭圆',text:'文本'} as const;
const colors = {'#2563eb':'蓝色','#0f946e':'绿色','#d97706':'橙色','#be185d':'红色'};
const scene=computed(()=>{
  try {
    const doc=parse(source.value);
    const ids=new Set<string>();
    if(doc.elements.length>64 || JSON.stringify(doc).length>8192) return null;
    for(const item of doc.elements){
      if(typeof item.id!=='string'||ids.has(item.id)||typeof item.type!=='string'||(item.text!=null&&typeof item.text!=='string')) return null;
      if([item.x,item.y,item.width,item.height].some(n=>!Number.isFinite(n)||Math.abs(n)>10000)) return null;
      ids.add(item.id);
    }
    return doc;
  } catch {return null;}
});
const problem=computed(()=>scene.value?'':'请检查 JSON、元素编号及尺寸，最多 64 个元素、8192 字符');
const shapes=computed(()=>scene.value?.elements??[]);
const selectedId=ref(saved.value?.settings.selectedId??'');
const selected=computed(()=>shapes.value.find(n=>n.id===selectedId.value)??shapes.value[0]);
const activeId=computed(()=>selected.value?.id??'');
const dirty=computed(()=>JSON.stringify(scene.value)!==JSON.stringify(saved.value?.data.document)||activeId.value!==saved.value?.settings.selectedId);
const snapshot=()=>({data:{document:parse(source.value)},settings:{selectedId:activeId.value}});
const error = ref('');
const saving = store.saving;
async function save() {
  if (saving.value || problem.value) return;
  error.value = '';
  try { await store.save(snapshot()); }
  catch { error.value = '保存失败，请检查私有存储权限后重试'; }
}
function update(elements:Shape[]){
  if(!scene.value) return false;
  const next=JSON.stringify({...scene.value,elements});
  if(next.length>8192){error.value='画布 JSON 不能超过 8192 字符';return false;}
  error.value='';source.value=next;return true;
}
function add(type:keyof typeof kinds){
  const n=shapes.value.length;
  if(n>=64)return;
  let index=n+1;
  while(shapes.value.some(item=>item.id==='shape-'+index)) index++;
  const id='shape-'+index;
  const item={id,type,x:25+n%3*205,y:25+Math.floor(n/3)*100,width:155,height:type==='text'?38:70,text:'',strokeColor:'#2563eb',strokeWidth:2};
  if(update([...shapes.value,item]))selectedId.value=id;
}
function edit(changes:Partial<Shape>){
  update(shapes.value.map(item=>item===selected.value?{...item,...changes}:item));
}
function remove(){if(update(shapes.value.filter(item=>item!==selected.value)))selectedId.value='';}
function resize(field:typeof dimensions[number],event:Event){edit({[field]:numberValue(event,field)});}
function color(value?:string){return typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:'#2563eb';}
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
    source.value=JSON.stringify(next.data.document);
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
<header><div><h1>Excalidraw 画布编辑器</h1><p role="status">{{ saving ? '保存中…' : dirty ? '有未保存更改' : '已保存' }}</p></div>
<button type="button" class="primary" data-action-key="save" :disabled="saving || !!problem || !dirty" @click="save">保存画布</button></header>
<p v-if="problem || error" role="alert">{{ problem || error }}</p>
<div class="tools">
<button type="button" v-for="(name,kind) in kinds" :key="kind" :data-action-key="'add-'+kind" :disabled="!scene||shapes.length>=64" @click="add(kind)">添加{{name}}</button>
<button type="button" data-action-key="remove" :disabled="!selected" @click="remove">删除选中</button>
<small>{{shapes.length}} 个元素</small>
</div>
<section class="stage"><svg :viewBox="[bounds.x,bounds.y,bounds.width,bounds.height].join(' ')" width="100%" height="260" role="img" aria-label="画布预览">
<g v-for="item in shapes" :key="item.id" @click="selectedId=item.id" :transform="'translate('+item.x+' '+item.y+')'">
<rect :width="item.width" :height="item.height" :rx="item.type==='ellipse'?item.width/2:4" :ry="item.type==='ellipse'?item.height/2:4" :fill="item.type==='text'?'transparent':color(item.backgroundColor??item.strokeColor)" style="fill-opacity:0.14" :stroke="item.type==='text'?'transparent':color(item.strokeColor)" stroke-width="2" />
<text x="10" :y="item.height/2+5" :style="{fill:color(item.strokeColor)}">{{item.text}}</text>
<rect v-if="item.id===activeId" x="-4" y="-4" :width="item.width+8" :height="item.height+8" fill="none" stroke="currentColor" stroke-dasharray="4 4" />
</g>
<text v-if="!shapes.length" x="20" y="100">添加一个图形或文本开始绘制</text>
</svg></section>
<template v-if="selected">
<div class="fields">
<label>选择元素<select data-action-key="element" :value="activeId" @change="selectedId=($event.target as HTMLSelectElement).value"><option v-for="item in shapes" :key="item.id" :value="item.id">{{item.text||item.id}}</option></select></label>
<label>选中元素文本<input data-action-key="label" type="text" maxlength="160" :value="selected.text??''" @input="edit({text:($event.target as HTMLInputElement).value})" /></label>
<label>描边与文字<select data-action-key="color" :value="color(selected.strokeColor)" @change="edit({strokeColor:($event.target as HTMLSelectElement).value})"><option v-if="!Object.hasOwn(colors,color(selected.strokeColor))" :value="color(selected.strokeColor)">自定义</option><option v-for="(name,hex) in colors" :key="hex" :value="hex">{{name}}</option></select></label>
</div>
<div class="fields"><label v-for="(field,i) in dimensions" :key="field">{{ ['X 坐标','Y 坐标','宽度','高度'][i] }}<input type="number" :data-action-key="field" :min="i<2 ? -10000 : 1" max="10000" :value="selected[field]" @change="resize(field,$event)" /></label></div>
</template>
<label>Excalidraw JSON · {{source.length}} / 8192<textarea aria-label="Excalidraw JSON" data-action-key="json" :value="source" maxlength="8192" @input="source=($event.target as HTMLTextAreaElement).value;error='' "></textarea></label>
</main>
</template>
