import { describe, expect, it } from 'vitest';
import { validateProductionManifest } from '../src/manifest';

const manifest = {
  schemaVersion: '1.1',
  id: 'example.plugin',
  version: '1.0.0',
  trustLevel: 'sandboxed',
  hostVersionRange: '>=1.2.0',
  runtime: 'worker',
  workerRuntime: 'pooled',
  executionApiVersion: 1,
  entry: { worker: 'dist/worker.js' },
  permissions: ['ui.contribute'],
  capabilities: [],
  contributes: {},
};

describe('pooled production manifest', () => {
  it('accepts headless workers and Remote UI pages only', () => {
    validateProductionManifest(manifest);
    const page = { id: 'main', title: 'Main' };
    validateProductionManifest({ ...manifest, contributes: { pages: [page] } });
    validateProductionManifest({
      ...manifest,
      permissions: ['ui.contribute', 'files.read', 'files.write'],
      contributes: {
        pages: [page],
        knowledgeEditors: [
          {
            id: 'text',
            title: 'Text',
            pageId: 'main',
            workerRequired: true,
            formats: [{ id: 'text', displayName: 'Text', extensions: ['.txt'] }],
            capabilities: ['open', 'edit', 'save', 'derive'],
          },
        ],
      },
    });
    for (const change of [
      { runtime: 'hybrid' },
      { runtime: 'ui' },
      { runtime: undefined },
      { executionApiVersion: undefined },
      { workerRuntime: undefined, executionApiVersion: undefined },
      { workerRuntime: 'browser' },
      { workerRuntime: 'utility' },
      { entry: { ui: 'dist/index.html' } },
      { entry: { ...manifest.entry, ui: 'dist/index.html' } },
      { entry: { worker: 'dist/worker.html' } },
      { entry: { worker: 'dist/../worker.js' } },
      { contributes: { mystery: [] } },
      { iframe: 'legacy.html' },
      { ui: { htmlEntry: 'page.html' } },
      { nativeUi: {} },
      ...[{ entry: 'page.html' }, { iframeUrl: 'page.html' }, { render: 'iframe' }].map(
        (fields) => ({ contributes: { pages: [{ ...page, ...fields }] } })
      ),
      {
        contributes: {
          widgets: [{ id: 'custom', title: 'Old', render: 'custom', entry: 'card.html' }],
        },
      },
    ])
      expect(
        () => validateProductionManifest({ ...manifest, ...change }),
        JSON.stringify(change)
      ).toThrow(/PLUGIN_/);
  });
});
