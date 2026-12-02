import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const componentSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_content_shapes.tsx'),
  'utf8'
);
const graphicsSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_diagram_graphics.tsx'),
  'utf8'
);
const styleSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/components/KnowledgeTldrawCanvas.vue'),
  'utf8'
);

describe('knowledge input/output flowchart border', () => {
  it('renders the input/output boundary as a continuous polygon stroke', () => {
    expect(componentSource).toContain('knowledge-tldraw-flowchart-border');
    expect(componentSource).toContain("shape.props.kind === 'input-output'");
    expect(componentSource).toContain('<polygon');
  });

  it('renders the decision boundary as a continuous polygon stroke', () => {
    expect(componentSource).toContain("shape.props.kind === 'decision'");
    expect(componentSource).toContain("const isDecision = shape.props.kind === 'decision';");
    expect(componentSource).toContain('knowledge-tldraw-flowchart-border');
    expect(componentSource).toContain('${width / 2},0 ${width},${height / 2}');
    const decisionStyles = styleSource.slice(
      styleSource.indexOf(':deep(.knowledge-tldraw-shape--decision) {'),
      styleSource.indexOf(':deep(.knowledge-tldraw-shape--input-output) {')
    );
    expect(decisionStyles).toContain('border: 0;');
    expect(decisionStyles).toContain('background: transparent;');
    expect(decisionStyles).toContain('clip-path: none;');
    expect(styleSource).toContain(':deep(.knowledge-tldraw-flowchart-border polygon)');
  });

  it('does not cover the input/output boundary with a clipped pseudo-element', () => {
    expect(styleSource).not.toContain(
      ':deep(.knowledge-tldraw-shape--input-output)::before {\n  position: absolute'
    );
    const inputOutputStyles = styleSource.slice(
      styleSource.indexOf(':deep(.knowledge-tldraw-shape--input-output)')
    );
    expect(inputOutputStyles).not.toContain('clip-path: inherit');
    expect(styleSource).toContain('.knowledge-tldraw-flowchart-border');
  });

  it('keeps line-style variables available for the SVG stroke', () => {
    expect(styleSource).toContain('--knowledge-shape-dash-array');
  });

  it('draws subprocess rails inside the SVG surface on both sides', () => {
    expect(graphicsSource).toContain("case 'subprocess':");
    expect(graphicsSource).toContain('x1={railInset}');
    expect(graphicsSource).toContain('x1={w - railInset}');
    expect(styleSource).toContain(
      '.knowledge-tldraw-shape--subprocess .knowledge-tldraw-flowchart-label'
    );
  });
});
