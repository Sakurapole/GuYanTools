import { describe, expect, it } from 'vitest';
import { resizeKnowledgeBox } from './knowledge_canvas_resize';

describe('knowledge canvas resize', () => {
  it('converts resize scale into persistent shape dimensions', () => {
    expect(resizeKnowledgeBox({ w: 180, h: 90 }, 1.5, 0.5)).toEqual({ w: 270, h: 45 });
  });

  it('prevents custom nodes from collapsing below the minimum size', () => {
    expect(resizeKnowledgeBox({ w: 180, h: 90 }, 0.01, 0.01, 32)).toEqual({ w: 32, h: 32 });
  });
});
