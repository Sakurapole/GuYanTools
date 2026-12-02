import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import {
  extractKnowledgeDiagramPlainText,
  hasVisibleSpecialStateLabel,
  parseKnowledgeUmlCompartments,
  serializeKnowledgeUmlCompartments,
} from './knowledge_diagram_content';
import {
  isKnowledgeNetworkDeviceCardKind,
  isKnowledgeNetworkKind,
  KnowledgeDiagramSurfaceSvg,
  KnowledgeFlowchartSurfaceSvg,
  KnowledgeNetworkGlyphSvg,
  KnowledgeToolThumbnailSvg,
  KnowledgeUmlActorSvg,
} from './knowledge_diagram_graphics';
import { KNOWLEDGE_CANVAS_TOOL_GROUPS } from './knowledge_canvas_tools';
import {
  createDefaultKnowledgeTldrawDocument,
  deriveKnowledgeCanvasText,
} from './knowledge_tldraw_codec';

const shapesSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_content_shapes.tsx'),
  'utf8'
);

describe('knowledge custom diagram shapes and editing', () => {
  it('binds diagram and flowchart editing state to tldraw getEditingShapeId so dropped UML nodes edit on double-click', () => {
    expect(shapesSource).not.toContain('const [editing, setEditing] = useState(false)');
    expect(shapesSource).toContain('editor.getEditingShapeId() === shape.id');
    expect(shapesSource).toContain('aria-label="UML class name"');
    expect(shapesSource).toContain('aria-label="UML attributes"');
    expect(shapesSource).toContain('aria-label="UML operations"');
  });

  it('parses and serializes three-compartment UML class, interface, and abstract class labels backward-compatibly', () => {
    const legacyClass = parseKnowledgeUmlCompartments('UserService', 'uml-class');
    expect(legacyClass).toEqual({
      name: 'UserService',
      attributes: '+ property: Type',
      operations: '+ operation(): void',
    });

    const legacyInterface = parseKnowledgeUmlCompartments('Repository', 'uml-interface');
    expect(legacyInterface).toEqual({
      name: 'Repository',
      attributes: '',
      operations: '+ operation(): void',
    });

    const serialized = serializeKnowledgeUmlCompartments({
      name: 'OrderAggregate',
      attributes: '- id: string\n- status: OrderStatus',
      operations: '+ submit(): void\n+ cancel(): void',
    });
    expect(parseKnowledgeUmlCompartments(serialized, 'uml-class')).toEqual({
      name: 'OrderAggregate',
      attributes: '- id: string\n- status: OrderStatus',
      operations: '+ submit(): void\n+ cancel(): void',
    });
    expect(extractKnowledgeDiagramPlainText(serialized, 'uml-class')).toBe(
      'OrderAggregate\n- id: string\n- status: OrderStatus\n+ submit(): void\n+ cancel(): void'
    );
  });

  it('keeps initial and final UML state nodes clean by default and shows custom labels when edited', () => {
    expect(hasVisibleSpecialStateLabel('初始状态', 'uml-initial')).toBe(false);
    expect(hasVisibleSpecialStateLabel('终止状态', 'uml-final')).toBe(false);
    expect(hasVisibleSpecialStateLabel('起点', 'uml-initial')).toBe(true);
    expect(hasVisibleSpecialStateLabel('已完成', 'uml-final')).toBe(true);
  });

  it('indexes knowledge-diagram text in deriveKnowledgeCanvasText', () => {
    const document = createDefaultKnowledgeTldrawDocument();
    const records = document.document.store as Record<string, unknown>;
    records['shape:uml'] = {
      id: 'shape:uml',
      typeName: 'shape',
      type: 'knowledge-diagram',
      x: 0,
      y: 0,
      rotation: 0,
      index: 'a1',
      parentId: 'page:page',
      props: {
        w: 220,
        h: 170,
        kind: 'uml-class',
        label: serializeKnowledgeUmlCompartments({
          name: 'AuthController',
          attributes: '- tokenService: TokenService',
          operations: '+ login(): Session',
        }),
      },
      meta: {},
    };
    records['shape:net'] = {
      id: 'shape:net',
      typeName: 'shape',
      type: 'knowledge-diagram',
      x: 260,
      y: 0,
      rotation: 0,
      index: 'a2',
      parentId: 'page:page',
      props: {
        w: 160,
        h: 100,
        kind: 'network-router',
        label: '核心边缘路由器',
      },
      meta: {},
    };

    const derived = deriveKnowledgeCanvasText(document);
    expect(derived.text).toContain('AuthController');
    expect(derived.text).toContain('tokenService');
    expect(derived.text).toContain('核心边缘路由器');
    expect(derived.markdown).toContain('login(): Session');
  });

  it('renders dedicated SVG graphics for all 12 network topology nodes, UML nodes, flowchart nodes, and sidebar thumbnails', () => {
    const networkGroup = KNOWLEDGE_CANVAS_TOOL_GROUPS.find((group) => group.id === 'network');
    expect(networkGroup?.tools).toHaveLength(12);

    const glyphHtmlSet = new Set<string>();
    for (const tool of networkGroup!.tools) {
      const kind = String(tool.props.kind);
      expect(isKnowledgeNetworkKind(kind)).toBe(true);
      const surfaceHtml = renderToStaticMarkup(
        createElement(KnowledgeDiagramSurfaceSvg, { kind, width: 160, height: 110 })
      );
      expect(surfaceHtml).toContain('<svg');

      const glyphHtml = renderToStaticMarkup(createElement(KnowledgeNetworkGlyphSvg, { kind }));
      expect(glyphHtml).toContain('<svg');
      expect(glyphHtml.length).toBeGreaterThan(80);
      glyphHtmlSet.add(glyphHtml);

      if (kind !== 'network-cloud' && kind !== 'network-internet' && kind !== 'network-database') {
        expect(isKnowledgeNetworkDeviceCardKind(kind)).toBe(true);
      }
    }
    // Every single network topology kind must have a distinct vector graphic
    expect(glyphHtmlSet.size).toBe(12);

    const umlKinds = [
      'uml-class',
      'uml-interface',
      'uml-abstract-class',
      'uml-use-case',
      'uml-package',
      'uml-note',
      'uml-component',
      'uml-node',
      'uml-state',
      'uml-initial',
      'uml-final',
      'cylinder',
    ];
    for (const kind of umlKinds) {
      const html = renderToStaticMarkup(
        createElement(KnowledgeDiagramSurfaceSvg, { kind, width: 180, height: 120 })
      );
      expect(html).toContain('<svg');
    }
    const actorHtml = renderToStaticMarkup(createElement(KnowledgeUmlActorSvg));
    expect(actorHtml).toContain('<circle');
    expect(actorHtml).toContain('<path');

    for (const flowKind of ['terminator', 'process', 'document', 'database', 'subprocess']) {
      const html = renderToStaticMarkup(
        createElement(KnowledgeFlowchartSurfaceSvg, { kind: flowKind, width: 180, height: 90 })
      );
      expect(html).toContain('<svg');
    }

    for (const tool of KNOWLEDGE_CANVAS_TOOL_GROUPS.flatMap((group) => group.tools)) {
      const thumbHtml = renderToStaticMarkup(
        createElement(KnowledgeToolThumbnailSvg, { kind: tool.previewKind })
      );
      expect(thumbHtml).toContain('<svg');
    }
  });
});
