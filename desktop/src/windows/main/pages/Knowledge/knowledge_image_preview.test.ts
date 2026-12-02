import { describe, expect, it } from 'vitest';
import { getKnowledgeImagePreviewSize } from './knowledge_image_preview';

describe('knowledge image preview sizing', () => {
  it('fits the original aspect ratio within the available preview area', () => {
    expect(getKnowledgeImagePreviewSize(2400, 1200, 800, 500, 1)).toEqual({
      width: 800,
      height: 400,
    });
    expect(getKnowledgeImagePreviewSize(900, 1800, 800, 600, 1)).toEqual({
      width: 300,
      height: 600,
    });
  });

  it('scales the fitted image by the user zoom factor', () => {
    expect(getKnowledgeImagePreviewSize(2400, 1200, 800, 500, 1.5)).toEqual({
      width: 1200,
      height: 600,
    });
  });

  it('returns an empty size until image and viewport dimensions are available', () => {
    expect(getKnowledgeImagePreviewSize(0, 1200, 800, 500, 1)).toEqual({ width: 0, height: 0 });
  });
});
