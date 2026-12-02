import { describe, expect, it } from 'vitest';
import {
  consumeKnowledgeCanvasClickSuppression,
  markKnowledgeCanvasDragCreated,
  resetKnowledgeCanvasClickSuppression,
} from './knowledge_canvas_drag';

describe('knowledge canvas drag click suppression', () => {
  it('keeps suppressing the generated click until it is consumed', () => {
    const guard = { value: false };

    markKnowledgeCanvasDragCreated(guard);

    expect(consumeKnowledgeCanvasClickSuppression(guard)).toBe(true);
    expect(consumeKnowledgeCanvasClickSuppression(guard)).toBe(false);
  });

  it('can clear suppression when the pointer gesture is cancelled', () => {
    const guard = { value: true };

    resetKnowledgeCanvasClickSuppression(guard);

    expect(consumeKnowledgeCanvasClickSuppression(guard)).toBe(false);
  });
});
