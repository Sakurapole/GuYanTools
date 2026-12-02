import { describe, expect, it } from 'vitest';
import { validateProductionManifest } from '../src/manifest';

const manifest = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: '1.1',
  id: 'example.plugin',
  trustLevel: 'sandboxed',
  runtime: 'hybrid',
  entry: { ui: 'dist/index.html', worker: 'dist/worker.html' },
  permissions: [],
  capabilities: [],
  contributes: {},
  ...overrides,
});

describe('production plugin manifest', () => {
  it('validates knowledge editor declarations and required capabilities', () => {
    const editor = {
      id: 'excalidraw',
      title: 'Excalidraw',
      pageId: 'editor',
      workerRequired: true,
      formats: [{
        id: 'excalidraw-json',
        displayName: 'Excalidraw JSON',
        extensions: ['.excalidraw', '.excalidraw.json'],
        mimeTypes: ['application/vnd.excalidraw+json'],
      }],
      capabilities: ['open', 'edit', 'save', 'export', 'derive'],
    };
    const input = {
      entry: { ui: 'dist/index.html', worker: 'dist/worker.html' },
      permissions: ['files.read', 'files.write'],
      contributes: {
        pages: [{ id: 'editor', title: 'Editor', routePath: '/editor' }],
        knowledgeEditors: [editor],
      },
    };

    expect(() => validateProductionManifest(manifest(input))).not.toThrow();
    expect(() => validateProductionManifest(manifest({
      ...input,
      contributes: { ...input.contributes, knowledgeEditors: [{ ...editor, pageId: 'missing' }] },
    }))).toThrow('PLUGIN_KNOWLEDGE_EDITOR_INVALID');
    expect(() => validateProductionManifest(manifest({
      ...input,
      entry: { ui: 'dist/index.html' },
    }))).toThrow('PLUGIN_KNOWLEDGE_EDITOR_INVALID');
    expect(() => validateProductionManifest(manifest({
      ...input,
      permissions: ['files.read'],
    }))).toThrow('PLUGIN_KNOWLEDGE_EDITOR_INVALID');
    expect(() => validateProductionManifest(manifest({
      ...input,
      contributes: { ...input.contributes, knowledgeEditors: [{
        ...editor,
        formats: [{ ...editor.formats[0], extensions: ['excalidraw'] }],
      }] },
    }))).toThrow('PLUGIN_KNOWLEDGE_EDITOR_INVALID');
  });

  it('rejects utility and bare JavaScript worker entrypoints', () => {
    expect(() => validateProductionManifest(manifest({ workerRuntime: 'utility' }))).toThrow(
      'PLUGIN_RUNTIME_INVALID'
    );
    expect(() => validateProductionManifest(manifest({
      entry: { ui: 'dist/index.html', worker: 'dist/worker.js' },
    }))).toThrow('PLUGIN_ENTRY_INVALID');
  });

  it('rejects unknown contribution types and path traversal', () => {
    expect(() => validateProductionManifest(manifest({ contributes: { mystery: [] } }))).toThrow(
      'PLUGIN_CONTRIBUTION_INVALID'
    );
    expect(() => validateProductionManifest(manifest({
      entry: { ui: 'dist/../other.html', worker: 'dist/worker.html' },
    }))).toThrow('PLUGIN_ENTRY_INVALID');
  });
});
