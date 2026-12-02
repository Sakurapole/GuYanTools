import { describe, expect, it } from 'vitest';
import {
  getKnowledgeCanvasLayoutActionDisabled,
  KNOWLEDGE_CANVAS_LAYOUT_ACTIONS,
  KNOWLEDGE_CANVAS_TOOL_GROUPS,
} from './knowledge_canvas_tools';
import { getKnowledgeFlowchartGeometryKind } from './knowledge_flowchart_geometry';

describe('knowledge canvas tool groups', () => {
  it('groups the common diagram libraries and content blocks for the left rail', () => {
    expect(KNOWLEDGE_CANVAS_TOOL_GROUPS.map((group) => group.id)).toEqual([
      'content',
      'flowchart',
      'uml',
      'network',
      'basic',
    ]);
    expect(
      KNOWLEDGE_CANVAS_TOOL_GROUPS.find((group) => group.id === 'flowchart')?.tools
    ).toHaveLength(7);
    expect(KNOWLEDGE_CANVAS_TOOL_GROUPS.find((group) => group.id === 'flowchart')?.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'terminator' }),
        expect.objectContaining({ id: 'decision' }),
        expect.objectContaining({ id: 'database' }),
      ])
    );
    expect(KNOWLEDGE_CANVAS_TOOL_GROUPS.find((group) => group.id === 'uml')?.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'uml-class', type: 'knowledge-diagram' }),
        expect.objectContaining({ id: 'uml-interface', type: 'knowledge-diagram' }),
        expect.objectContaining({ id: 'uml-actor', type: 'knowledge-diagram' }),
        expect.objectContaining({ id: 'uml-use-case', type: 'knowledge-diagram' }),
      ])
    );
    expect(KNOWLEDGE_CANVAS_TOOL_GROUPS.find((group) => group.id === 'network')?.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'network-server', type: 'knowledge-diagram' }),
        expect.objectContaining({ id: 'network-router', type: 'knowledge-diagram' }),
        expect.objectContaining({ id: 'network-switch', type: 'knowledge-diagram' }),
        expect.objectContaining({ id: 'network-firewall', type: 'knowledge-diagram' }),
      ])
    );
  });

  it('provides a semantic thumbnail kind for every library item', () => {
    const tools = KNOWLEDGE_CANVAS_TOOL_GROUPS.flatMap((group) => group.tools);

    expect(tools.length).toBeGreaterThanOrEqual(35);
    expect(tools.every((tool) => typeof tool.previewKind === 'string')).toBe(true);
  });

  it('requires two shapes for alignment and three for distribution', () => {
    expect(KNOWLEDGE_CANVAS_LAYOUT_ACTIONS).toHaveLength(8);
    expect(getKnowledgeCanvasLayoutActionDisabled('align-left', 1)).toBe(true);
    expect(getKnowledgeCanvasLayoutActionDisabled('align-left', 2)).toBe(false);
    expect(getKnowledgeCanvasLayoutActionDisabled('distribute-horizontal', 2)).toBe(true);
    expect(getKnowledgeCanvasLayoutActionDisabled('distribute-horizontal', 3)).toBe(false);
  });

  it('maps flowchart nodes to their real geometry instead of rotating a rectangle', () => {
    expect(getKnowledgeFlowchartGeometryKind('terminator')).toBe('stadium');
    expect(getKnowledgeFlowchartGeometryKind('process')).toBe('rectangle');
    expect(getKnowledgeFlowchartGeometryKind('decision')).toBe('diamond');
    expect(getKnowledgeFlowchartGeometryKind('input-output')).toBe('parallelogram');
    expect(getKnowledgeFlowchartGeometryKind('document')).toBe('document');
    expect(getKnowledgeFlowchartGeometryKind('database')).toBe('database');
    expect(getKnowledgeFlowchartGeometryKind('subprocess')).toBe('subprocess');
    expect(getKnowledgeFlowchartGeometryKind('ellipse')).toBe('ellipse');
    expect(getKnowledgeFlowchartGeometryKind('hexagon')).toBe('hexagon');
    expect(getKnowledgeFlowchartGeometryKind('uml-actor')).toBe('uml-actor');
    expect(getKnowledgeFlowchartGeometryKind('uml-use-case')).toBe('uml-use-case');
    expect(getKnowledgeFlowchartGeometryKind('network-cloud')).toBe('cloud');
    expect(getKnowledgeFlowchartGeometryKind('network-router')).toBe('hexagon');
    expect(getKnowledgeFlowchartGeometryKind('network-database')).toBe('database');
  });
});
