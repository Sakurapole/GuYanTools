import { describe, expect, it, vi } from 'vitest';
import { enableKnowledgeCanvasSnapping } from './knowledge_canvas_snap';

describe('knowledge canvas snap', () => {
  it('enables tldraw snapping by default for every shape util', () => {
    const updateUserPreferences = vi.fn();

    enableKnowledgeCanvasSnapping({ user: { updateUserPreferences } });

    expect(updateUserPreferences).toHaveBeenCalledWith({ isSnapMode: true });
  });
});
