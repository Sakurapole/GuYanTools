import { describe, expect, it } from 'vitest';
import { getKnowledgeShapeStyle } from './knowledge_canvas_styles';

describe('knowledge canvas shape styles', () => {
  it('keeps the background independent when only the border color changes', () => {
    expect(
      getKnowledgeShapeStyle({ color: 'red', fill: 'solid', dash: 'dashed', size: 'l' })
    ).toEqual({
      '--knowledge-shape-color': '#dc2626',
      '--knowledge-shape-background-color': '#2563eb',
      '--knowledge-shape-label-color': '#1f2937',
      '--knowledge-shape-fill': 'color-mix(in srgb, #2563eb 28%, var(--ui-surface-panel))',
      '--knowledge-shape-dash': 'dashed',
      '--knowledge-shape-dash-array': '8 6',
      '--knowledge-shape-width': '3px',
    });
  });

  it('uses independent background and label colors for custom shapes', () => {
    expect(
      getKnowledgeShapeStyle({
        color: 'red',
        backgroundColor: 'yellow',
        labelColor: 'green',
        fill: 'solid',
      })
    ).toMatchObject({
      '--knowledge-shape-color': '#dc2626',
      '--knowledge-shape-background-color': '#eab308',
      '--knowledge-shape-label-color': '#16a34a',
      '--knowledge-shape-fill': 'color-mix(in srgb, #eab308 28%, var(--ui-surface-panel))',
    });
  });

  it('falls back to stable defaults for old custom shape records', () => {
    expect(getKnowledgeShapeStyle({})).toEqual({
      '--knowledge-shape-color': '#2563eb',
      '--knowledge-shape-background-color': '#2563eb',
      '--knowledge-shape-label-color': '#1f2937',
      '--knowledge-shape-fill': 'color-mix(in srgb, #2563eb 14%, var(--ui-surface-panel))',
      '--knowledge-shape-dash': 'solid',
      '--knowledge-shape-dash-array': 'none',
      '--knowledge-shape-width': '2px',
    });
  });

  it('renders arbitrary HEX values selected with the native color picker', () => {
    expect(
      getKnowledgeShapeStyle({
        color: '#123456',
        backgroundColor: '#abcdef',
        labelColor: '#f00',
      })
    ).toMatchObject({
      '--knowledge-shape-color': '#123456',
      '--knowledge-shape-background-color': '#abcdef',
      '--knowledge-shape-label-color': '#ff0000',
    });
  });

  it('supports tldraw no-stroke and lined-fill values', () => {
    expect(
      getKnowledgeShapeStyle({
        color: 'green',
        backgroundColor: 'green',
        fill: 'lined-fill',
        dash: 'none',
        size: 'xl',
      })
    ).toEqual({
      '--knowledge-shape-color': '#16a34a',
      '--knowledge-shape-background-color': '#16a34a',
      '--knowledge-shape-label-color': '#1f2937',
      '--knowledge-shape-fill':
        'repeating-linear-gradient(135deg, color-mix(in srgb, #16a34a 24%, transparent) 0 4px, transparent 4px 8px), var(--ui-surface-panel)',
      '--knowledge-shape-dash': 'none',
      '--knowledge-shape-dash-array': 'none',
      '--knowledge-shape-width': '4px',
    });
  });
});
