import { describe, expect, it } from 'vitest';
import {
  createKnowledgeRichTextDocument,
  normalizeKnowledgeRichTextDocument,
  parseKnowledgeRichTextDocument,
  readKnowledgeRichTextText,
} from './knowledge_rich_text_content';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  normalizeKnowledgeTldrawSnapshot,
  createDefaultKnowledgeTldrawDocument,
  deriveKnowledgeCanvasText,
  parseKnowledgeTldrawDocument,
  serializeKnowledgeTldrawDocument,
} from './knowledge_tldraw_codec';

const shapeSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_content_shapes.tsx'),
  'utf8'
);

describe('knowledge rich text content', () => {
  it('provides a structured-cloneable rich text document model', () => {
    const content = createKnowledgeRichTextDocument('Hello');
    expect(() => structuredClone({ content })).not.toThrow();
    expect(parseKnowledgeRichTextDocument(content).content?.[0].content?.[0].text).toBe('Hello');
    expect(readKnowledgeRichTextText(content)).toBe('Hello');
  });

  it('normalizes malformed and legacy text content into a valid document', () => {
    expect(parseKnowledgeRichTextDocument('bad json').type).toBe('doc');
    expect(readKnowledgeRichTextText('plain legacy text')).toBe('plain legacy text');
    expect(normalizeKnowledgeRichTextDocument(null)).toContain('"type":"doc"');
  });

  it('registers the rich text tool and restores old shapes with valid defaults', () => {
    expect(shapeSource).toContain('KnowledgeRichTextShapeUtil');
    expect(shapeSource).toContain("KNOWLEDGE_RICH_TEXT_SHAPE = 'knowledge-rich-text'");
    const toolSource = readFileSync(
      resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_tools.ts'),
      'utf8'
    );
    expect(toolSource).toContain("id: 'rich-text'");
    expect(toolSource).toContain("type: 'knowledge-rich-text'");

    const document = createDefaultKnowledgeTldrawDocument();
    const snapshot = document.document;
    const records = snapshot.store as unknown as Record<string, Record<string, unknown>>;
    records['shape:rich-text'] = {
      id: 'shape:rich-text',
      typeName: 'shape',
      type: 'knowledge-rich-text',
      x: 0,
      y: 0,
      rotation: 0,
      index: 'a1',
      parentId: 'page:page',
      props: { content: 'old text' },
      meta: {},
    };
    records['shape:formatted'] = {
      ...records['shape:rich-text'],
      id: 'shape:formatted',
      index: 'a2',
      props: {
        w: 400,
        h: 200,
        content: JSON.stringify({
          type: 'doc',
          content: [
            {
              type: 'heading',
              attrs: { level: 2, textAlign: 'center' },
              content: [{ type: 'text', text: '画布标题', marks: [{ type: 'bold' }] }],
            },
          ],
        }),
      },
    };
    const normalized = normalizeKnowledgeTldrawSnapshot(snapshot);
    expect(() => structuredClone(normalized)).not.toThrow();
    expect(
      (normalized.store as unknown as Record<string, { props: { content: string } }>)[
        'shape:rich-text'
      ].props.content
    ).toContain('"type":"doc"');
    const restored = parseKnowledgeTldrawDocument(
      serializeKnowledgeTldrawDocument({
        ...document,
        document: normalized,
      })
    );
    expect(
      Object.values(restored.document.store).find((record) => record.id === 'shape:formatted')
    ).toMatchObject({
      type: 'knowledge-rich-text',
      props: {
        title: '富文本',
        w: 400,
        h: 200,
        content: (records['shape:formatted'].props as { content: string }).content,
      },
    });
    expect(deriveKnowledgeCanvasText(restored).text).toContain('画布标题');
    expect(readKnowledgeRichTextText(createKnowledgeRichTextDocument())).toBe('');
  });
});
