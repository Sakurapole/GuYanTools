export type Element = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  strokeColor?: string;
  backgroundColor?: string;
  strokeWidth?: number;
  fontSize?: number;
  [key: string]: unknown;
};

export type Document = {
  type: 'excalidraw';
  version: number;
  source: string;
  elements: Element[];
  appState: Record<string, unknown>;
  [key: string]: unknown;
};

export function parse(source: string): Document {
  const input = JSON.parse(source) as Partial<Document>;
  if (!input || !Array.isArray(input.elements)) throw new Error('EXCALIDRAW_INVALID_DOCUMENT');
  return {
    ...input,
    type: 'excalidraw',
    version: input.version || 2,
    source: input.source || 'guyantools',
    appState: input.appState || {},
    elements: input.elements.map((item, index) => ({
      ...item,
      id: item.id || 'element-' + index,
      type: item.type || 'rectangle',
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
      width: Math.max(1, Number(item.width) || 180),
      height: Math.max(1, Number(item.height) || 100),
    })),
  };
}

export function serialize(value: Document) { return JSON.stringify(value, null, 2); }

export function derive(value: Document) {
  const text = value.elements.map((item) => item.text || '').filter(Boolean).join('\n');
  return { contentText: text || 'Excalidraw diagram', contentMarkdown: text ? '# Excalidraw\n\n' + text : '# Excalidraw' };
}

function xml(value: string) {
  return value.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c] || c));
}

export function renderElement(item: Element) {
  const stroke = xml(item.strokeColor || '#1f2937');
  const fill = xml(item.backgroundColor || 'transparent');
  if (item.type === 'text') return '<text x="' + item.x + '" y="' + (item.y + (Number(item.fontSize) || 20)) + '" fill="' + stroke + '" font-size="' + (Number(item.fontSize) || 20) + '">' + xml(item.text || '') + '</text>';
  if (item.type === 'ellipse') return '<ellipse cx="' + (item.x + item.width / 2) + '" cy="' + (item.y + item.height / 2) + '" rx="' + item.width / 2 + '" ry="' + item.height / 2 + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + (Number(item.strokeWidth) || 2) + '"/>';
  return '<rect x="' + item.x + '" y="' + item.y + '" width="' + item.width + '" height="' + item.height + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + (item.strokeWidth || 2) + '"/>';
}

export function renderSvg(value: Document) {
  const width = Math.max(800, ...value.elements.map((e) => e.x + e.width + 40));
  const height = Math.max(600, ...value.elements.map((e) => e.y + e.height + 40));
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '"><rect width="100%" height="100%" fill="white"/>' + value.elements.map(renderElement).join('') + '</svg>';
}
