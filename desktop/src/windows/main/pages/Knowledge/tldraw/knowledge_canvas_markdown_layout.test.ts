import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resizeKnowledgeBox } from './knowledge_canvas_resize';

const styleSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/components/KnowledgeTldrawCanvas.vue'),
  'utf8'
);
const shapeSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_content_shapes.tsx'),
  'utf8'
);
const scrollbarSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_scrollbar.tsx'),
  'utf8'
);

describe('knowledge canvas Markdown layout', () => {
  it('lets Markdown content fill the resizable node through the scrollbar content part', () => {
    const contentPartStart = styleSource.indexOf(
      ':deep(.knowledge-tldraw-content-scrollbar--markdown)::part(content)'
    );
    const contentPartEnd = styleSource.indexOf('\n}', contentPartStart);
    const contentPart = styleSource.slice(contentPartStart, contentPartEnd);

    expect(contentPart).toContain('display: flex;');
    expect(contentPart).toContain('flex-direction: column;');
    expect(contentPart).toContain('height: 100%;');
    expect(shapeSource).toContain('knowledge-tldraw-shape--markdown');
    expect(shapeSource).toContain('knowledge-tldraw-content-scrollbar--markdown');
    expect(shapeSource).toContain('knowledge-tldraw-content-scrollbar--editor');
    expect(shapeSource).toContain('useLayoutEffect');
    expect(shapeSource).toContain('markdownEditorRef');
    expect(shapeSource).toContain(
      '[shape.props.markdown, shape.props.w, shape.props.h, shape.props.fontSize]'
    );
    expect(
      shapeSource.match(
        /<KnowledgeCanvasScrollbar className="knowledge-tldraw-content-scrollbar knowledge-tldraw-content-scrollbar--markdown/g
      )
    ).toHaveLength(2);
    expect(scrollbarSource).toContain("'gt-scrollbar'");
    expect(scrollbarSource).toContain('defineCustomElements');
    expect(shapeSource).toContain('width: Number((shape.props as { w: number }).w)');
    expect(shapeSource).toContain('height: Number((shape.props as { h: number }).h)');
    const editorStyles = styleSource.slice(
      styleSource.indexOf(':deep(.knowledge-tldraw-shape__editor) {'),
      styleSource.indexOf(':deep(.knowledge-tldraw-shape__editor:focus) {')
    );
    expect(editorStyles).toContain('flex: 0 0 auto;');
    expect(editorStyles).toContain('min-height: 100%;');
    expect(editorStyles).toContain('overflow: hidden;');
  });

  it('keeps Markdown content dimensions in sync with resized shape props', () => {
    expect(resizeKnowledgeBox({ w: 360, h: 240 }, 1.5, 0.75)).toEqual({
      w: 540,
      h: 180,
    });
  });
});
