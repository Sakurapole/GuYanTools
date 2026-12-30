import { describe, expect, it } from 'vitest';
import { isProxy, reactive } from 'vue';
import { createTLStore } from '@tldraw/editor';
import { PageRecordType } from '@tldraw/tlschema';
import {
  cloneKnowledgeTldrawSnapshot,
  normalizeKnowledgeTldrawSnapshot,
  createDefaultKnowledgeTldrawDocument,
  createKnowledgeTldrawDocumentFromMarkdown,
  deriveKnowledgeCanvasText,
  parseKnowledgeTldrawDocument,
  serializeKnowledgeTldrawDocument,
} from './knowledge_tldraw_codec';

describe('knowledge tldraw document codec', () => {
  it('preserves searchable nested text when converting Markdown into canvas shapes', () => {
    const doc = createKnowledgeTldrawDocumentFromMarkdown('Heading\n- [ ] Task');
    const derived = deriveKnowledgeCanvasText(doc);
    expect(derived.text).toContain('Heading');
    expect(derived.markdown).toContain('- [ ] Task');
  });

  it('creates a new document without legacy canvas elements', () => {
    const document = createDefaultKnowledgeTldrawDocument('Research canvas');

    expect(document.type).toBe('guyantools.knowledge-tldraw-page');
    expect(document.version).toBe(1);
    expect(document.document.store).toBeDefined();
    expect(Object.keys(document.document.store)).toHaveLength(0);
  });

  it('round-trips the new envelope', () => {
    const document = createDefaultKnowledgeTldrawDocument('Round trip');
    const parsed = parseKnowledgeTldrawDocument(serializeKnowledgeTldrawDocument(document));

    expect(parsed.type).toBe(document.type);
    expect(parsed.version).toBe(document.version);
    expect(parsed.document.store).toEqual(document.document.store);
  });

  it('converts a Vue-reactive snapshot into structured-cloneable data', () => {
    const sourceStore = createTLStore();
    sourceStore.put([
      PageRecordType.create({
        id: 'page:page' as never,
        name: 'Canvas',
        index: 'a1' as never,
        meta: {},
      }),
    ]);
    const snapshot = sourceStore.getStoreSnapshot();
    sourceStore.dispose();
    const reactiveSnapshot = reactive(snapshot);
    const clone = cloneKnowledgeTldrawSnapshot(reactiveSnapshot as never);

    expect(isProxy(clone)).toBe(false);
    expect(() => structuredClone(clone)).not.toThrow();
    expect(() => createTLStore({ snapshot: clone })).not.toThrow();
  });

  it('restores required defaults for custom shapes from older canvas records', () => {
    const document = createDefaultKnowledgeTldrawDocument();
    const store = document.document.store as Record<string, unknown>;
    store['shape:flow'] = {
      id: 'shape:flow',
      typeName: 'shape',
      type: 'knowledge-flowchart',
      x: 0,
      y: 0,
      rotation: 0,
      index: 'a1',
      parentId: 'page:page',
      props: { kind: 'process', label: '处理', w: 180, h: 90 },
      meta: {},
    };

    const normalized = normalizeKnowledgeTldrawSnapshot(document.document);
    const shape = (normalized.store as Record<string, any>)['shape:flow'];

    expect(shape.props).toMatchObject({
      color: 'blue',
      fill: 'semi',
      dash: 'solid',
      size: 'm',
    });
  });

  it('does not migrate malformed or legacy canvas payloads', () => {
    const parsed = parseKnowledgeTldrawDocument(
      JSON.stringify({ type: 'guyantools.canvas-page', version: 2, elements: [] }),
      'Blank canvas'
    );

    expect(parsed.type).toBe('guyantools.knowledge-tldraw-page');
    expect(Object.keys(parsed.document.store)).toHaveLength(0);
  });

  it('derives searchable text from knowledge shapes', () => {
    const document = createDefaultKnowledgeTldrawDocument();
    const records = document.document.store as Record<string, unknown>;
    records['shape:rich'] = {
      id: 'shape:rich',
      typeName: 'shape',
      type: 'knowledge-rich-text',
      x: 0,
      y: 0,
      rotation: 0,
      index: 'a1',
      parentId: 'page:page',
      props: { w: 200, h: 100, text: 'A research note' },
      meta: {},
    } as never;
    records['shape:markdown'] = {
      id: 'shape:markdown',
      typeName: 'shape',
      type: 'knowledge-markdown',
      x: 0,
      y: 0,
      rotation: 0,
      index: 'a2',
      parentId: 'page:page',
      props: { w: 200, h: 100, markdown: '# Findings' },
      meta: {},
    } as never;
    records['shape:code'] = {
      id: 'shape:code',
      typeName: 'shape',
      type: 'knowledge-code',
      x: 0,
      y: 0,
      rotation: 0,
      index: 'a3',
      parentId: 'page:page',
      props: { w: 200, h: 100, language: 'ts', code: 'const value = 1' },
      meta: {},
    } as never;

    const derived = deriveKnowledgeCanvasText(document);

    expect(derived.text).toContain('A research note');
    expect(derived.markdown).toContain('# Findings');
    expect(derived.markdown).toContain('```ts');
    expect(derived.markdown).toContain('const value = 1');
  });
});
