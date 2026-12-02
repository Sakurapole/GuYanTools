import { describe, expect, it, vi } from 'vitest';
import { KnowledgeEditorSessionRegistry } from './knowledge_editor_sessions';

function session(readOnly = false) {
  const handlers = {
    readWorkingAsset: vi.fn().mockResolvedValue({ bytesBase64: 'eA==', fileName: 'a', mimeType: 'text/plain', version: 1 }),
    saveWorkingAsset: vi.fn().mockResolvedValue({ assetHandle: 'asset', version: 2, hash: 'hash' }),
    saveDerivedContent: vi.fn().mockResolvedValue(undefined),
    exportFile: vi.fn().mockResolvedValue('saved'),
    setDirty: vi.fn().mockResolvedValue(undefined),
    setReady: vi.fn().mockResolvedValue(undefined),
  };
  const context = { pageHandle: 'page', assetHandle: 'asset', pluginId: 'plugin', editorId: 'editor', pageId: 'page', formatId: 'format', fileName: 'a', mimeType: 'text/plain', readOnly, currentVersion: 1, capabilities: ['open', 'edit', 'save', 'export', 'derive'] };
  return { context, handlers };
}

describe('KnowledgeEditorSessionRegistry', () => {
  it('requires a host-bound sender and never trusts caller identity', async () => {
    const registry = new KnowledgeEditorSessionRegistry();
    expect(() => registry.readWorkingAsset(9)).toThrow('KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    const bound = session();
    registry.bind(9, bound.context, bound.handlers);
    expect(registry.getContext(9)).toEqual({
      pageHandle: 'page', assetHandle: 'asset', formatId: 'format', fileName: 'a', mimeType: 'text/plain', readOnly: false, currentVersion: 1,
    });
    await registry.saveWorkingAsset(9, { bytesBase64: 'eA==', expectedVersion: 1 });
    expect(bound.handlers.saveWorkingAsset).toHaveBeenCalledWith({ bytesBase64: 'eA==', expectedVersion: 1 });
  });

  it('rejects writes for read-only sessions and revokes disabled plugins', async () => {
    const registry = new KnowledgeEditorSessionRegistry();
    const readOnly = session(true);
    registry.bind(1, readOnly.context, readOnly.handlers);
    expect(() => registry.saveWorkingAsset(1, { bytesBase64: 'eA==', expectedVersion: 1 })).toThrow('KNOWLEDGE_EDITOR_READ_ONLY');
    registry.revokePlugin('plugin');
    expect(() => registry.readWorkingAsset(1)).toThrow('KNOWLEDGE_EDITOR_SESSION_REQUIRED');
  });

  it('tracks dirty state on the sender-bound session', async () => {
    const registry = new KnowledgeEditorSessionRegistry();
    const bound = session();
    const onDirty = vi.fn();
    registry.bind(7, bound.context, bound.handlers, onDirty);

    await registry.setDirty(7, true);
    expect(registry.isDirty(7)).toBe(true);
    expect(onDirty).toHaveBeenCalledWith(true);
    await registry.setDirty(7, false);
    expect(registry.isDirty(7)).toBe(false);
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });
});
