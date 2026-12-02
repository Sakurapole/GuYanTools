export type DiagramNode = { id: string; label: string; x: number; y: number; width: number; height: number; style: Record<string, string> };
export type DiagramEdge = { id: string; source: string; target: string; label: string };
export type Diagram = { nodes: DiagramNode[]; edges: DiagramEdge[]; texts: string[] };

export function extractDrawioText(source: string): string[] {
  if (source.length > 30 * 1024 * 1024) throw new Error('DRAWIO_FILE_TOO_LARGE');
  if (/<!DOCTYPE|<!ENTITY|<\s*(script|foreignObject|iframe|object|embed)\b/i.test(source)) {
    throw new Error('DRAWIO_UNSAFE_XML');
  }
  const xml = new DOMParser().parseFromString(source, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('DRAWIO_INVALID_XML');
  if (!['mxfile', 'mxGraphModel'].includes(xml.documentElement?.tagName || '')) {
    throw new Error('DRAWIO_UNSUPPORTED_XML');
  }
  return [...xml.querySelectorAll('mxCell[value]')]
    .map((cell) => cell.getAttribute('value') || '')
    .map((value) => value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function safeParser(source: string) {
  if (source.length > 30 * 1024 * 1024) throw new Error('DRAWIO_FILE_TOO_LARGE');
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('DRAWIO_UNSAFE_XML');
  if (/<\s*(script|foreignObject|iframe|object|embed)\b/i.test(source) || /\son[a-z]+\s*=/i.test(source) || /(?:href|src)\s*=\s*["']\s*(?:https?:|file:|javascript:|data:text\/html)/i.test(source)) throw new Error('DRAWIO_UNSAFE_XML');
  const xml = new DOMParser().parseFromString(source, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('DRAWIO_INVALID_XML');
  if (!['mxfile', 'mxGraphModel'].includes(xml.documentElement?.tagName || '')) throw new Error('DRAWIO_UNSUPPORTED_XML');
  return xml;
}

export function parseDrawio(source: string): Diagram {
  const xml = safeParser(source);
  const cells = [...xml.querySelectorAll('mxCell')];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  for (const cell of cells) {
    const id = cell.getAttribute('id') || '';
    if (cell.getAttribute('edge') === '1') {
      edges.push({ id, source: cell.getAttribute('source') || '', target: cell.getAttribute('target') || '', label: cell.getAttribute('value') || '' });
      continue;
    }
    if (cell.getAttribute('vertex') !== '1') continue;
    const geometry = cell.querySelector('mxGeometry');
    const style = Object.fromEntries((cell.getAttribute('style') || '').split(';').filter(Boolean).map((entry) => { const index = entry.indexOf('='); return index < 0 ? [entry, '1'] : [entry.slice(0, index), entry.slice(index + 1)]; }));
    nodes.push({ id, label: cell.getAttribute('value') || '', x: Number(geometry?.getAttribute('x')) || 0, y: Number(geometry?.getAttribute('y')) || 0, width: Number(geometry?.getAttribute('width')) || 100, height: Number(geometry?.getAttribute('height')) || 50, style });
  }
  return { nodes, edges, texts: nodes.map((node) => node.label).filter(Boolean) };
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
