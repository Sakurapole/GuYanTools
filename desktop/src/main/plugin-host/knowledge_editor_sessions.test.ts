import { describe, expect, it, vi } from 'vitest';
import { KnowledgeEditorSessionRegistry } from './knowledge_editor_sessions';
import { PluginApiError } from './plugin_api_error';

function session(readOnly = false) {
  const handlers = {
    getAssetMetadata: vi.fn().mockResolvedValue({
      assetHandle: 'asset',
      fileName: 'a',
      mimeType: 'text/plain',
      extension: '.txt',
      sizeBytes: 1,
      hash: 'hash',
      version: 1,
    }),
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
    expect(() => registry.getAssetMetadata(9)).toThrow('KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    const bound = session();
    registry.bind(9, bound.context, bound.handlers);
    expect(registry.getContext(9)).toEqual({
      pageHandle: 'page', assetHandle: 'asset', formatId: 'format', fileName: 'a', mimeType: 'text/plain', readOnly: false, currentVersion: 1,
    });
    await registry.saveWorkingAsset(9, { bytesBase64: 'eA==', expectedVersion: 1 });
    expect(bound.handlers.saveWorkingAsset).toHaveBeenCalledWith({ bytesBase64: 'eA==', expectedVersion: 1 });
    await expect(registry.getAssetMetadata(9)).resolves.toMatchObject({ assetHandle: 'asset', version: 1 });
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

  it('blocks dirty close, clears state after save and closes after forceClose', async () => {
    const registry = new KnowledgeEditorSessionRegistry();
    const bound = session();
    registry.bind(11, bound.context, bound.handlers);
    await registry.setDirty(11, true);
    expect(registry.getSessionState(11)).toBe('dirty');
    expect(registry.requestClose(11)).toEqual({ allowed: false, state: 'dirty' });
    await registry.saveWorkingAsset(11, { bytesBase64: 'eA==', expectedVersion: 1 });
    expect(registry.getSessionState(11)).toBe('clean');
    expect(bound.handlers.setDirty).toHaveBeenLastCalledWith(false);
    expect(registry.requestClose(11)).toEqual({ allowed: true, state: 'closing' });
    registry.forceClose(11);
    expect(() => registry.getSessionState(11)).toThrow('KNOWLEDGE_EDITOR_SESSION_REQUIRED');
  });

  it('enters conflict state when the host reports a structured version conflict', async () => {
    const registry = new KnowledgeEditorSessionRegistry();
    const bound = session();
    bound.handlers.saveWorkingAsset.mockRejectedValueOnce(
      new PluginApiError('VERSION_CONFLICT', 'KNOWLEDGE_EDITOR_VERSION_CONFLICT', {
        expectedVersion: 1,
        actualVersion: 2,
      })
    );
    registry.bind(12, bound.context, bound.handlers);
    await expect(
      registry.saveWorkingAsset(12, { bytesBase64: 'eA==', expectedVersion: 1 })
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(registry.getSessionState(12)).toBe('conflict');
    expect(registry.requestClose(12)).toEqual({ allowed: false, state: 'conflict' });
  });

  it('binds pooled sessions by token and cross-checks runtime and remote ownership', async () => {
    const registry = new KnowledgeEditorSessionRegistry();
    const bound = session();
    const token = registry.createEditorSessionToken();
    const remoteSessionId = '22222222-2222-4222-8222-222222222222';
    registry.bindPooled(token, -7, remoteSessionId, bound.context, bound.handlers);
    expect(registry.getContextForToken(token, -7, remoteSessionId)).toEqual(bound.context);
    await expect(registry.getAssetMetadataForToken(token, -7, remoteSessionId)).resolves.toMatchObject({
      assetHandle: 'asset',
    });
    expect(() => registry.getContextForToken(token, 8, 'remote-session')).toThrow(
      'KNOWLEDGE_EDITOR_SESSION_OWNER_MISMATCH'
    );
    expect(() => registry.getContextForToken(token, -7, '33333333-3333-4333-8333-333333333333')).toThrow(
      'KNOWLEDGE_EDITOR_SESSION_OWNER_MISMATCH'
    );
    registry.revokeRemoteSession(remoteSessionId);
    expect(() => registry.getContextForToken(token, -7, remoteSessionId)).toThrow(
      'KNOWLEDGE_EDITOR_SESSION_REQUIRED'
    );
  });

  it('supports host close handshake lookup by remote session id', async () => {
    const registry = new KnowledgeEditorSessionRegistry();
    const bound = session();
    const token = registry.createEditorSessionToken();
    const remoteSessionId = '44444444-4444-4444-8444-444444444444';
    registry.bindPooled(token, -9, remoteSessionId, bound.context, bound.handlers);

    expect(registry.getSessionStateForRemoteSession(remoteSessionId)).toBe('clean');
    expect(registry.requestCloseForRemoteSession(remoteSessionId)).toEqual({
      allowed: true,
      state: 'closing',
    });
    registry.forceCloseForRemoteSession(remoteSessionId);
    expect(() => registry.getSessionStateForRemoteSession(remoteSessionId)).toThrow(
      'KNOWLEDGE_EDITOR_SESSION_REQUIRED'
    );
  });
});
