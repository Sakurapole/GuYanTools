export type DiagramNode = { id: string; label: string; x: number; y: number; width: number; height: number; style: Record<string, string> };
export type DiagramEdge = { id: string; source: string; target: string; label: string };
export type Diagram = { nodes: DiagramNode[]; edges: DiagramEdge[]; texts: string[] };

// Edit only the requested XML spans. Unrelated styles, metadata and geometry stay intact.
type Tag = {name:string; attrs:Record<string,string>; start:number; openEnd:number; end:number; children:Tag[]};
function invalid(): never { throw new Error('DRAWIO_INVALID_XML'); }
function decode(value:string) {
  const entities:Record<string,string> = {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'};
  return value.replace(/&(#x[\da-fA-F]+|#\d+|amp|quot|apos|lt|gt);|&/g,(_,key:string)=>{
    if(!key) invalid();
    if(key[0]!=='#') return entities[key];
    const code = key[1]==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
    return code>0 && code<=0x10ffff ? String.fromCodePoint(code) : invalid();
  });
}

function readGraph(source:string) {
  if(source.length > 30*1024*1024) throw new Error('DRAWIO_FILE_TOO_LARGE');
  if(/<!DOCTYPE|<!ENTITY|<\s*(script|foreignObject|iframe|object|embed)\b/i.test(source)) throw new Error('DRAWIO_UNSAFE_XML');
  const stack:Tag[]=[];
  let top:Tag|undefined;
  const tokens = /\s+|<!--[^]*?-->|<\?xml\s[^]*?\?>|<\/([\w:.-]+)\s*>|<([\w:.-]+)/gy;
  const attr = /\s+([\w:.-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/gy;
  const close = /\s*\/?>/gy;
  let pos=0;
  while(pos<source.length){
    tokens.lastIndex=pos;
    const token=tokens.exec(source) ?? invalid();
    pos=tokens.lastIndex;
    if(token[1]){
      const prev=stack.pop();
      if(!prev || prev.name!==token[1]) invalid();
      prev.end=pos;
    }
    if(!token[2]) continue;
    const name=token[2];
    const attrs:Record<string,string>=Object.create(null);
    while(true){
      attr.lastIndex=pos;
      const m=attr.exec(source);
      if(!m) break;
      const key=m[1];
      if(Object.hasOwn(attrs,key)) invalid();
      const value=decode(m[2]??m[3]);
      if(/^on[a-z]+$/i.test(key)||(/^(?:href|src|xlink:href)$/i.test(key)&&/^\s*(?:https?:|file:|javascript:|data:)/i.test(value))) throw new Error('DRAWIO_UNSAFE_XML');
      attrs[key]=value;
      pos=attr.lastIndex;
    }
    close.lastIndex=pos;
    const end=close.exec(source) ?? invalid();
    pos=close.lastIndex;
    const tag:Tag={name,attrs,start:token.index,openEnd:pos,end:pos,children:[]};
    if(stack.length) stack[stack.length-1].children.push(tag);
    else if(top) invalid(); else top=tag;
    if(!end[0].endsWith('/>')) stack.push(tag);
  }
  if(!top||stack.length) invalid();
  const model=top.name==='mxfile'?top.children.find(t=>t.name==='diagram')?.children.find(t=>t.name==='mxGraphModel'):top;
  if(model?.name!=='mxGraphModel') throw new Error('DRAWIO_UNSUPPORTED_XML');
  const root=model.children.find(t=>t.name==='root') ?? invalid();
  const cells=root.children.filter(t=>t.name==='mxCell');
  if(!cells.length) invalid();
  const ids=new Set<string>();
  for(const {attrs} of cells){
    if(!attrs.id || ids.has(attrs.id)) invalid();
    ids.add(attrs.id);
  }
  return {cells,ids,root};
}

export function extractDrawioText(source:string) {
  return readGraph(source).cells.map(({attrs})=>(attrs.value??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean);
}

export function parseDrawio(source:string):Diagram {
  const {cells}=readGraph(source);
  const nodes:DiagramNode[]=[];
  const edges:DiagramEdge[]=[];
  for(const cell of cells){
    const {id,value:label='',source:from='',target='',style='',edge,vertex}=cell.attrs;
    if(edge==='1') edges.push({id,source:from,target,label});
    else if(vertex==='1'){
      const g=cell.children.find(t=>t.name==='mxGeometry')?.attrs;
      const geometry={x:Number(g?.x??0),y:Number(g?.y??0),width:Number(g?.width??100),height:Number(g?.height??50)};
      if(Object.values(geometry).some(v=>!Number.isFinite(v)||Math.abs(v)>10000)||geometry.width<=0||geometry.height<=0) invalid();
      nodes.push({id,label,...geometry,style:Object.fromEntries(style.split(';').filter(Boolean).map(entry=>{
        const i=entry.indexOf('='); return i<0?[entry,'1']:[entry.slice(0,i),entry.slice(i+1)];
      }))});
    }
  }
  return {nodes,edges,texts:[...nodes,...edges].map(item=>item.label).filter(Boolean)};
}

function patch(source:string,tag:Tag,changes:Record<string,string>) {
  const attrs=Object.entries({...tag.attrs,...changes}).map(([key,value])=>key+'="'+escapeHtml(value)+'"').join(' ');
  const ending=source.slice(tag.openEnd-2,tag.openEnd)==='/>'? '/>':'>';
  return source.slice(0,tag.start)+'<'+tag.name+' '+attrs+ending+source.slice(tag.openEnd);
}

export function editCell(source:string,id:string,key:'value'|'x'|'y'|'width'|'height',value:string){
  const cell=readGraph(source).cells.find(c=>c.attrs.id===id) ?? invalid();
  const tag=key==='value'?cell:cell.children.find(t=>t.name==='mxGeometry');
  if(!tag) throw new Error('此节点缺少 mxGeometry，请先补充 XML');
  return patch(source,tag,{[key]:value});
}
export function addCell(source:string,label:string,link?:{from:string;to:string}){
  const {ids,cells,root}=readGraph(source);
  let i=1;
  while(ids.has('cell-'+i)) i++;
  const id='cell-'+i;
  const n=cells.filter(c=>c.attrs.vertex==='1').length;
  const parent=cells.find(c=>c.attrs.parent==='0' && !c.attrs.vertex && !c.attrs.edge)?.attrs.id ?? '0';
  const start='<mxCell id="'+id+'" parent="'+escapeHtml(parent)+'" value="'+escapeHtml(label)+'" ';
  const xml=link ? start+'edge="1" source="'+escapeHtml(link.from)+'" target="'+escapeHtml(link.to)+'"><mxGeometry relative="1" as="geometry"/></mxCell>' : start+'vertex="1"><mxGeometry x="'+(30+n%3*210)+'" y="'+(35+Math.floor(n/3)*115)+'" width="150" height="60" as="geometry"/></mxCell>';
  const at=source.lastIndexOf('</root',root.end);
  return {id,source:source.slice(0,at)+xml+source.slice(at)};
}
export function removeCell(source:string,id:string){
  for(const cell of readGraph(source).cells.reverse()){
    const a=cell.attrs;
    if(a.id===id || (a.edge==='1'&&(a.source===id||a.target===id))) source=source.slice(0,cell.start)+source.slice(cell.end);
  }
  return source;
}

function escapeHtml(value: string) { return value.replace(/[&<>"']/g, (item) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[item] || item)); }
function color(style: Record<string, string>, key: string, fallback: string) { const value = style[key]; return value && /^[#a-zA-Z0-9(),.% -]+$/.test(value) ? value : fallback; }
export function renderDrawio(diagram: Diagram) {
  const width = Math.max(800, ...diagram.nodes.map((node) => node.x + node.width + 30));
  const height = Math.max(600, ...diagram.nodes.map((node) => node.y + node.height + 30));
  const byId = new Map(diagram.nodes.map((node) => [node.id, node]));
  const lines = diagram.edges.map((edge) => { const a = byId.get(edge.source); const b = byId.get(edge.target); if (!a || !b) return ''; return '<line x1="' + (a.x + a.width / 2) + '" y1="' + (a.y + a.height / 2) + '" x2="' + (b.x + b.width / 2) + '" y2="' + (b.y + b.height / 2) + '" stroke="#64748b" stroke-width="2"/>'; }).join('');
  const boxes = diagram.nodes.map((node) => '<g><rect x="' + node.x + '" y="' + node.y + '" width="' + node.width + '" height="' + node.height + '" rx="4" fill="' + color(node.style, 'fillColor', '#ffffff') + '" stroke="' + color(node.style, 'strokeColor', '#334155') + '"/><text x="' + (node.x + node.width / 2) + '" y="' + (node.y + node.height / 2) + '" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="14" fill="#111827">' + escapeHtml(node.label) + '</text></g>').join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '"><rect width="100%" height="100%" fill="white"/>' + lines + boxes + '</svg>';
}
