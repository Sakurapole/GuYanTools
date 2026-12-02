import { afterEach, describe, expect, it } from 'vitest';
import { KNOWLEDGE_CANVAS_TOOL_GROUPS } from './knowledge_canvas_tools';
import {
  loadKnowledgeCanvasToolOrder,
  moveKnowledgeCanvasToolGroup,
  saveKnowledgeCanvasToolOrder,
} from './knowledge_canvas_tool_order';

const groups = KNOWLEDGE_CANVAS_TOOL_GROUPS;
const ids = (items: typeof groups) => items.map(({ id }) => id);
const storageKey = 'knowledge.canvas.toolGroupOrder';

afterEach(() => window.localStorage.removeItem(storageKey));

describe('knowledge canvas tool group order', () => {
  it('moves a group before an earlier target or after a later target', () => {
    expect(ids(moveKnowledgeCanvasToolGroup(groups, 'basic', 'content', 'before'))).toEqual([
      'basic',
      'content',
      'flowchart',
      'uml',
      'network',
    ]);
    expect(ids(moveKnowledgeCanvasToolGroup(groups, 'content', 'network', 'after'))).toEqual([
      'flowchart',
      'uml',
      'network',
      'content',
      'basic',
    ]);
    expect(ids(groups)[0]).toBe('content');
  });

  it('preserves the original order for self, adjacent no-op, and unknown drops', () => {
    expect(moveKnowledgeCanvasToolGroup(groups, 'basic', 'basic', 'after')).toBe(groups);
    expect(moveKnowledgeCanvasToolGroup(groups, 'content', 'flowchart', 'before')).toBe(groups);
    expect(moveKnowledgeCanvasToolGroup(groups, 'basic', 'missing', 'after')).toBe(groups);
  });

  it('restores the latest saved order from local storage', () => {
    const reordered = moveKnowledgeCanvasToolGroup(groups, 'uml', 'content', 'before');
    saveKnowledgeCanvasToolOrder(reordered);
    expect(JSON.parse(window.localStorage.getItem(storageKey)!)).toEqual(ids(reordered));
    expect(loadKnowledgeCanvasToolOrder()).toEqual(reordered);
  });

  it('skips removed and duplicate IDs and appends groups missing from the preference', () => {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify(['basic', 'removed', 'basic', 1, 'uml'])
    );
    expect(ids(loadKnowledgeCanvasToolOrder())).toEqual([
      'basic',
      'uml',
      'content',
      'flowchart',
      'network',
    ]);
  });

  it('uses the default order for missing, malformed, or incompatible preferences', () => {
    expect(loadKnowledgeCanvasToolOrder()).toEqual(groups);
    window.localStorage.setItem(storageKey, '{');
    expect(loadKnowledgeCanvasToolOrder()).toEqual(groups);
    window.localStorage.setItem(storageKey, '{"order":["basic"]}');
    expect(loadKnowledgeCanvasToolOrder()).toEqual(groups);
  });
});
