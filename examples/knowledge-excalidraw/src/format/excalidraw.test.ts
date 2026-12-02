import { describe, expect, it } from 'vitest';
import { derive, parse, renderSvg, serialize } from './excalidraw';

describe('Excalidraw codec', () => {
  it('preserves unknown document and element fields while deriving text', () => {
    const value = parse(JSON.stringify({ type: 'excalidraw', version: 2, elements: [{ id: 'a', type: 'text', x: 1, y: 2, width: 30, height: 20, text: 'Hello', customField: { keep: true } }], appState: {}, customDocumentField: 'keep' }));
    expect(value.customDocumentField).toBe('keep');
    expect(value.elements[0]?.customField).toEqual({ keep: true });
    expect(derive(value).contentText).toBe('Hello');
    expect(JSON.parse(serialize(value)).customDocumentField).toBe('keep');
  });

  it('renders text and shape elements as an SVG document', () => {
    const value = parse(JSON.stringify({ elements: [{ id: 'r', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }, { id: 't', type: 'text', x: 10, y: 10, width: 80, height: 20, text: '<safe>' }] }));
    const svg = renderSvg(value);
    expect(svg).toContain('<rect');
    expect(svg).toContain('&lt;safe&gt;');
  });
});
