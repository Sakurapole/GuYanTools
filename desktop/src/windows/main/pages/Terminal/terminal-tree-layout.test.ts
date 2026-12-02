import { describe, expect, it } from 'vitest';
import { buildBalancedTreeLayout } from './terminal-tree-layout';

describe('buildBalancedTreeLayout', () => {
  it('starts four panes as two independently resizable columns', () => {
    const model = buildBalancedTreeLayout(
      ['a', 'b', 'c', 'd'],
      () => undefined,
      (item) => item
    );

    expect(model.items.map((item) => item.rect)).toEqual([
      { left: 0, top: 0, width: 50, height: 50 },
      { left: 0, top: 50, width: 50, height: 50 },
      { left: 50, top: 0, width: 50, height: 50 },
      { left: 50, top: 50, width: 50, height: 50 },
    ]);
    expect(model.handles.map(({ orientation, splitKey }) => ({ orientation, splitKey }))).toEqual([
      { orientation: 'vertical', splitKey: '["a","b","c","d"]' },
      { orientation: 'horizontal', splitKey: '["a","b"]' },
      { orientation: 'horizontal', splitKey: '["c","d"]' },
    ]);
  });

  it('keeps a local child split independent from the other column', () => {
    const ratios: Record<string, number> = { '["a","b"]': 0.25, '["c","d"]': 0.75 };
    const model = buildBalancedTreeLayout(
      ['a', 'b', 'c', 'd'],
      (key) => ratios[key],
      (item) => item
    );

    expect(model.items[0].rect).toEqual({ left: 0, top: 0, width: 50, height: 25 });
    expect(model.items[1].rect).toEqual({ left: 0, top: 25, width: 50, height: 75 });
    expect(model.items[2].rect).toEqual({ left: 50, top: 0, width: 50, height: 75 });
    expect(model.items[3].rect).toEqual({ left: 50, top: 75, width: 50, height: 25 });
  });

  it('retains a subtree ratio by pane identity after a pane is removed', () => {
    const model = buildBalancedTreeLayout(
      ['a', 'b', 'c'],
      (key) => (key === '["a","b"]' ? 0.3 : undefined),
      (item) => item
    );

    expect(model.items[0].rect.height).toBe(30);
    expect(model.items[1].rect.height).toBe(70);
  });
});
