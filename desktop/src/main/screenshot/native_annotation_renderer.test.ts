import { describe, expect, it } from 'vitest';
import type { NativeScreenshotAnnotation } from '@/contracts/native_screenshot';
import { renderAnnotationsOnBgra } from './native_annotation_renderer';

const makeAnnotation = (
  tool: NativeScreenshotAnnotation['tool'],
  points: NativeScreenshotAnnotation['points']
): NativeScreenshotAnnotation => ({
  id: `test-${tool}`,
  tool,
  points,
  color: '#ff0000',
  strokeWidth: 1,
  text: tool === 'text' ? 'A' : undefined,
  fontSize: 8,
  opacity: 1,
});

describe('native screenshot annotation renderer', () => {
  it('renders all nine tools into the pixel buffer', () => {
    const tools: NativeScreenshotAnnotation['tool'][] = [
      'rect',
      'ellipse',
      'arrow',
      'line',
      'text',
      'pen',
      'mosaic',
      'highlight',
      'number',
    ];
    const points = [{ x: 2, y: 2 }, { x: 18, y: 18 }, { x: 24, y: 7 }];
    for (const tool of tools) {
      const source = Buffer.alloc(32 * 32 * 4, 255);
      for (let offset = 0; offset < source.length; offset += 4) {
        const pixel = offset / 4;
        source[offset] = pixel % 251;
        source[offset + 1] = (pixel * 3) % 251;
        source[offset + 2] = (pixel * 7) % 251;
      }
      const output = renderAnnotationsOnBgra(source, 32, 32, [makeAnnotation(tool, points)]);
      expect(output).not.toEqual(source);
      expect(output).toHaveLength(source.length);
    }
  });

  it('clips strokes to the image and leaves the input buffer unchanged', () => {
    const source = Buffer.alloc(8 * 8 * 4, 255);
    const original = Buffer.from(source);
    const output = renderAnnotationsOnBgra(source, 8, 8, [
      makeAnnotation('line', [{ x: -100, y: -100 }, { x: 100, y: 100 }]),
    ]);
    expect(output).not.toEqual(original);
    expect(source).toEqual(original);
    expect(output).toHaveLength(original.length);
  });
});
