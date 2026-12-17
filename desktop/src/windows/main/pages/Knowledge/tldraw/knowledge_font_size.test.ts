import { describe, expect, it } from 'vitest';
import { readCanvasFontSize, parseCanvasFontSize, supportsCanvasFontSize } from './knowledge_font_size';

describe('canvas font size', () => {
  it('keeps the legacy text size and uses a persisted numeric override', () => {
    expect(readCanvasFontSize({ type: 'text', props: { size: 'l' } }, 16)).toBe(36);
    expect(readCanvasFontSize({ type: 'arrow', props: { size: 'l', fontSize: 31 } }, 16)).toBe(31);
  });
  it('accepts integer px values from 8 to 96', () => {
    expect(parseCanvasFontSize('8')).toBe(8);
    expect(parseCanvasFontSize('96')).toBe(96);
    for (const value of ['', '7', '97', '13.5', '20px', Infinity]) expect(parseCanvasFontSize(value)).toBeUndefined();
  });
  it('offers editing for labels and content blocks, not strokes and generated references', () => {
    expect(supportsCanvasFontSize('knowledge-code')).toBe(true);
    expect(supportsCanvasFontSize('note')).toBe(true);
    expect(supportsCanvasFontSize('frame')).toBe(true);
    expect(supportsCanvasFontSize('draw')).toBe(false);
    expect(supportsCanvasFontSize('knowledge-page-card')).toBe(false);
  });
});
