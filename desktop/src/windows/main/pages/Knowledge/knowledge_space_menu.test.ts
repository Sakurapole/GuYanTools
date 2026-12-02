import { describe, expect, it, vi } from 'vitest';
import { createKnowledgeSpaceMenuItems } from './knowledge_space_menu';

describe('knowledge space context menu', () => {
  it('shows creation actions instead of sidebar personalization actions', () => {
    const actions = {
      createMarkdownPage: vi.fn(),
      createCanvasPage: vi.fn(),
      createBlockPage: vi.fn(),
      createFolder: vi.fn(),
    };
    const items = createKnowledgeSpaceMenuItems(actions);

    expect(items.map((item) => item.id)).toEqual([
      'knowledge-space-create-markdown-page',
      'knowledge-space-create-canvas-page',
      'knowledge-space-create-block-page',
      'knowledge-space-create-folder',
    ]);
    expect(items.some((item) => item.id.includes('personalization'))).toBe(false);
  });
});
