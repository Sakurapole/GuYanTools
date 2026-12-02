import { createTLStore, type TLStoreSnapshot } from '@tldraw/editor';
import {
  createKnowledgeRichTextDocument,
  normalizeKnowledgeRichTextDocument,
  readKnowledgeRichTextText,
} from './knowledge_rich_text_content';
import { extractKnowledgeDiagramPlainText } from './knowledge_diagram_content';
import {
  createShapeId,
  toRichText,
  type TLPage,
  type TLPageId,
  type TLTextShape,
} from '@tldraw/tlschema';

export interface KnowledgeTldrawDocument {
  type: 'guyantools.knowledge-tldraw-page';
  version: 1;
  document: TLStoreSnapshot;
  updatedAt: string;
}

export function createDefaultKnowledgeTldrawDocument(_title = 'Canvas'): KnowledgeTldrawDocument {
  const store = createTLStore();
  const document = store.getStoreSnapshot();
  store.dispose();
  return {
    type: 'guyantools.knowledge-tldraw-page',
    version: 1,
    document,
    updatedAt: new Date().toISOString(),
  };
}

export function createKnowledgeTldrawDocumentFromMarkdown(
  markdown: string,
  title = 'Canvas'
): KnowledgeTldrawDocument {
  const store = createTLStore();
  const page: TLPage = {
    id: 'page:page' as TLPageId,
    typeName: 'page',
    name: title,
    index: 'a1' as never,
    meta: {},
  };
  store.put([page]);
  const lines = markdown
    .replace(/\r\n/gu, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 120);
  const shapes: TLTextShape[] = (lines.length ? lines : [title]).map((line, index) => ({
    id: createShapeId(`knowledge-text-${index}`),
    typeName: 'shape',
    type: 'text',
    x: 120 + (index % 3) * 320,
    y: 120 + Math.floor(index / 3) * 120,
    rotation: 0,
    index: `a${index + 2}` as never,
    parentId: 'page:page' as TLPageId,
    isLocked: false,
    opacity: 1,
    props: {
      color: 'black',
      size: 'm',
      font: 'draw',
      textAlign: 'start',
      w: 280,
      richText: toRichText(line),
      scale: 1,
      autoSize: false,
    },
    meta: {},
  }));
  store.put(shapes);
  const document = store.getStoreSnapshot();
  store.dispose();
  return {
    type: 'guyantools.knowledge-tldraw-page',
    version: 1,
    document,
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeKnowledgeTldrawDocument(value: KnowledgeTldrawDocument) {
  return {
    ...value,
    type: 'guyantools.knowledge-tldraw-page' as const,
    version: 1 as const,
  };
}

export function cloneKnowledgeTldrawSnapshot(snapshot: TLStoreSnapshot): TLStoreSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as TLStoreSnapshot;
}

const KNOWLEDGE_SHAPE_DEFAULT_PROPS: Record<string, Record<string, unknown>> = {
  'knowledge-markdown': { w: 360, h: 240, title: 'Markdown', markdown: '# Markdown' },
  'knowledge-code': {
    w: 440,
    h: 260,
    title: '代码块',
    code: '',
    language: 'javascript',
  },
  'knowledge-rich-text': {
    w: 420,
    h: 260,
    title: '富文本',
    content: createKnowledgeRichTextDocument(),
  },
  'knowledge-flowchart': {
    w: 180,
    h: 90,
    kind: 'process',
    label: '处理',
    color: 'blue',
    backgroundColor: 'blue',
    labelColor: 'black',
    fill: 'semi',
    dash: 'solid',
    size: 'm',
  },
  'knowledge-diagram': {
    w: 180,
    h: 110,
    kind: 'uml-class',
    label: '节点',
    color: 'blue',
    backgroundColor: 'blue',
    labelColor: 'black',
    fill: 'semi',
    dash: 'solid',
    size: 'm',
  },
  'knowledge-page-card': { w: 260, h: 110, title: '知识页面', pageId: '' },
  'knowledge-todo-card': { w: 260, h: 100, title: 'Todo', todoId: '' },
  'knowledge-asset-card': { w: 280, h: 100, title: '附件', assetId: '', mimeType: '' },
};

export function normalizeKnowledgeTldrawSnapshot(snapshot: TLStoreSnapshot): TLStoreSnapshot {
  const normalized = cloneKnowledgeTldrawSnapshot(snapshot);
  const records = normalized.store as unknown as Record<string, Record<string, unknown>>;

  for (const record of Object.values(records)) {
    if (record.typeName !== 'shape') continue;
    const defaults = KNOWLEDGE_SHAPE_DEFAULT_PROPS[record.type as string];
    if (!defaults) continue;
    const props = isRecord(record.props) ? record.props : {};
    const definedProps = Object.fromEntries(
      Object.entries(props).filter(([, value]) => value !== undefined && value !== null)
    );
    const normalizedProps = { ...defaults, ...definedProps };
    record.props = normalizedProps;
    if (record.type === 'knowledge-rich-text') {
      normalizedProps.content = normalizeKnowledgeRichTextDocument(
        readString(definedProps.content)
      );
    }
  }

  return normalized;
}

export function parseKnowledgeTldrawDocument(
  value?: string | null,
  fallbackTitle?: string
): KnowledgeTldrawDocument {
  if (value) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (isKnowledgeTldrawDocument(parsed)) {
        return { ...parsed, updatedAt: parsed.updatedAt || new Date().toISOString() };
      }
    } catch {
      // Invalid data intentionally starts as a new canvas; no legacy migration is supported.
    }
  }
  return createDefaultKnowledgeTldrawDocument(fallbackTitle);
}

export function serializeKnowledgeTldrawDocument(value: KnowledgeTldrawDocument): string {
  return JSON.stringify({ ...value, updatedAt: new Date().toISOString() });
}

export function deriveKnowledgeCanvasText(value: KnowledgeTldrawDocument) {
  const records = Object.values(value.document.store as Record<string, unknown>)
    .filter(isRecord)
    .filter((record) => record.typeName === 'shape')
    .sort((a, b) => String(a.index ?? '').localeCompare(String(b.index ?? '')));
  const markdown: string[] = [];
  const text: string[] = [];

  for (const record of records) {
    const props = isRecord(record.props) ? record.props : {};
    const shapeText =
      record.type === 'knowledge-diagram'
        ? extractKnowledgeDiagramPlainText(readString(props.label), readString(props.kind))
        : readString(props.text) || readString(props.label) || '';
    if (shapeText.trim()) text.push(shapeText.trim());
    switch (record.type) {
      case 'knowledge-rich-text':
        {
          const content = readKnowledgeRichTextText(readString(props.content));
          if (content) {
            markdown.push(content);
            text.push(content);
          }
        }
        break;
      case 'knowledge-markdown': {
        const source = readString(props.markdown);
        if (source.trim()) {
          markdown.push(source.trim());
          text.push(
            source
              .split('')
              .filter((character) => !'`*_>#[]()!-'.includes(character))
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim()
          );
        }
        break;
      }
      case 'knowledge-code': {
        const code = readString(props.code);
        const language = readString(props.language);
        if (code.trim()) markdown.push(`\`\`\`${language}\n${code}\n\`\`\``);
        if (code.trim()) text.push(code.trim());
        break;
      }
      case 'knowledge-diagram': {
        const diagramText = extractKnowledgeDiagramPlainText(
          readString(props.label),
          readString(props.kind)
        );
        if (diagramText) {
          markdown.push(diagramText);
          text.push(diagramText);
        }
        break;
      }
      case 'knowledge-flowchart':
      case 'knowledge-page-card':
      case 'knowledge-todo-card':
      case 'knowledge-asset-card':
        if (shapeText.trim()) markdown.push(shapeText.trim());
        break;
      case 'text': {
        const richText = readString(props.text) || readRichTextText(props.richText);
        if (richText.trim()) {
          markdown.push(richText.trim());
          text.push(richText.trim());
        }
        break;
      }
      case 'geo':
        if (shapeText.trim()) markdown.push(shapeText.trim());
        break;
    }
  }
  return { markdown: markdown.join('\n\n'), text: [...new Set(text)].join('\n') };
}

function readRichTextText(value: unknown): string {
  if (!isRecord(value) || !Array.isArray(value.content)) return '';
  return value.content
    .flatMap((node) => (isRecord(node) && typeof node.text === 'string' ? [node.text] : []))
    .join(' ');
}

function isKnowledgeTldrawDocument(value: unknown): value is KnowledgeTldrawDocument {
  if (
    !isRecord(value) ||
    value.type !== 'guyantools.knowledge-tldraw-page' ||
    value.version !== 1
  ) {
    return false;
  }
  if (
    !isRecord(value.document) ||
    !isRecord(value.document.store) ||
    !isRecord(value.document.schema)
  ) {
    return false;
  }
  return Object.values(value.document.store).every(isRecord);
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
