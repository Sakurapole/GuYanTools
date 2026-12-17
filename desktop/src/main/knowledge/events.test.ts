import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createKnowledgeEditorSession } from './editor_host';
import { registerKnowledgeIpcHandlers } from './ipc';
import { onPluginDomainEvent, type PluginDomainEvent } from '../plugin-host/domain_events';

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
const page = { node: { id: 'page-1', title: 'private' }, page: { contentText: 'secret' } };
const db = {
  getKnowledgePage: vi.fn(),
  getKnowledgeAsset: vi.fn(),
  getLatestKnowledgeAssetVersion: vi.fn(),
  createKnowledgeAssetVersion: vi.fn(),
  createKnowledgePage: vi.fn().mockResolvedValue(page),
  updateKnowledgePage: vi.fn().mockResolvedValue(page),
  deleteKnowledgeNode: vi.fn(),
  importKnowledgeDocument: vi.fn(),
};
let root: string;
vi.mock('electron', () => ({
  app: { getPath: () => root },
  ipcMain: { handle: (name: string, fn: () => Promise<unknown>) => handlers.set(name, fn) },
}));
vi.mock('../../core/database', () => ({ dbManager: { getDatabase: () => db } }));
vi.mock('../app-config/manager', () => ({
  appConfigManager: {
    subscribe: vi.fn(),
    getConfig: async () => ({
      features: { knowledge: { maxImportFileSizeMb: 1, previewCacheTtlDays: 0 } },
    }),
  },
}));
const invoke = (name: string, ...args: unknown[]) =>
  handlers.get('knowledge:' + name)!(null, ...args);
const events: PluginDomainEvent[] = [];
let off: () => void;
beforeAll(registerKnowledgeIpcHandlers);
beforeEach(() => {
  off = onPluginDomainEvent((event) => events.push(event));
});
afterEach(() => {
  off();
  events.length = 0;
});

it('announces successful page changes without exposing content or rejected inputs', async () => {
  await invoke('create-page', { title: 'private' });
  await invoke('update-page', 'page-1', { contentText: 'secret' });
  await invoke('delete-node', 'page-1');
  db.deleteKnowledgeNode.mockRejectedValueOnce(new Error('denied'));
  await expect(invoke('delete-node', 'page-2')).rejects.toThrow('denied');
  expect(events).toEqual(
    ['knowledge.created', 'knowledge.updated', 'knowledge.deleted'].map((name) => ({
      name,
      data: { nodeId: 'page-1' },
    }))
  );
});

it('emits only for imported documents, skipping failed files and paths', async ({
  onTestFinished,
}) => {
  root = await mkdtemp(path.join(os.tmpdir(), 'knowledge-events-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'private.txt');
  await writeFile(file, 'secret');
  db.importKnowledgeDocument
    .mockResolvedValueOnce({ document: page, duplicateAsset: false })
    .mockResolvedValueOnce({ document: page, duplicateAsset: true });
  await invoke('import-files', {
    libraryId: 'lib',
    paths: [file, path.join(root, 'missing'), file],
  });
  expect(events).toEqual(
    ['knowledge.created', 'knowledge.updated'].map((name) => ({ name, data: { nodeId: 'page-1' } }))
  );
});

it('reports committed editor versions and derived saves, excluding conflicts and asset content', async ({
  onTestFinished,
}) => {
  root = await mkdtemp(path.join(os.tmpdir(), 'editor-events-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  db.getKnowledgePage.mockResolvedValue({
    page: { pageType: 'external_document', sourceAssetId: 'asset' },
  });
  db.getKnowledgeAsset.mockResolvedValue({
    id: 'asset',
    storagePath: path.join(root, 'private.txt'),
    originalName: 'private.txt',
  });
  db.getLatestKnowledgeAssetVersion.mockResolvedValue({ version: 1, hash: 'previous' });
  db.createKnowledgeAssetVersion.mockImplementation(
    async (input: { storagePath: string; version: number }) => input
  );
  const { handlers: editor } = await createKnowledgeEditorSession({
    pluginId: 'a',
    editorId: 'editor',
    formatId: 'format',
    pageId: 'page-1',
    assetId: 'asset',
  });
  const bytesBase64 = Buffer.from('private').toString('base64');
  await expect(editor.saveWorkingAsset({ bytesBase64, expectedVersion: 0 })).rejects.toThrow(
    'VERSION_CONFLICT'
  );
  await editor.saveWorkingAsset({ bytesBase64, expectedVersion: 1 });
  await editor.saveDerivedContent({ contentText: 'secret' });
  expect(events).toEqual(Array(2).fill({ name: 'knowledge.updated', data: { nodeId: 'page-1' } }));
});
