import { PluginApiError } from './plugin_api_error';
import type {
  KnowledgeEditorAssetMetadata,
  KnowledgeEditorCloseResult,
  KnowledgeEditorSessionState,
} from '@guyantools/plugin-sdk';
import { randomUUID } from 'node:crypto';

export interface KnowledgeEditorSessionContext {
  pageHandle: string;
  assetHandle: string;
  pluginId: string;
  editorId: string;
  pageId: string;
  formatId: string;
  fileName: string;
  mimeType: string;
  readOnly: boolean;
  currentVersion: number;
  capabilities?: string[];
}

export interface KnowledgeEditorSessionHandlers {
  getAssetMetadata: () => Promise<KnowledgeEditorAssetMetadata>;
  readWorkingAsset: () => Promise<{
    bytesBase64: string;
    fileName: string;
    mimeType: string;
    version: number;
  }>;
  saveWorkingAsset: (input: {
    bytesBase64: string;
    fileName?: string;
    mimeType?: string;
    expectedVersion: number;
  }) => Promise<{ assetHandle: string; version: number; hash: string }>;
  saveDerivedContent: (input: {
    contentText: string;
    contentMarkdown?: string;
    pluginSchemaVersion?: string;
    expectedVersion?: number;
  }) => Promise<void>;
  exportFile: (input: {
    bytesBase64: string;
    fileName: string;
    mimeType: string;
  }) => Promise<string>;
  setDirty: (dirty: boolean) => Promise<void>;
  setReady: (input: { canEdit: boolean; canSave: boolean }) => Promise<void>;
}

interface BoundSession {
  context: KnowledgeEditorSessionContext;
  handlers: KnowledgeEditorSessionHandlers;
  revoked: boolean;
  dirty: boolean;
  state: KnowledgeEditorSessionState;
  onDirty?: (dirty: boolean) => void;
}

interface PooledBoundSession extends BoundSession {
  editorSessionToken: string;
  runtimeId: number;
  remoteSessionId: string;
}

export class KnowledgeEditorSessionRegistry {
  private readonly sessions = new Map<number, BoundSession>();
  private readonly pooledSessions = new Map<string, PooledBoundSession>();
  private readonly pooledByRemoteSession = new Map<string, string>();
  private readonly issuedTokens = new Set<string>();

  createEditorSessionToken() {
    const token = randomUUID();
    this.issuedTokens.add(token);
    return token;
  }

  bind(
    senderId: number,
    context: KnowledgeEditorSessionContext,
    handlers: KnowledgeEditorSessionHandlers,
    onDirty?: (dirty: boolean) => void
  ) {
    this.sessions.set(senderId, {
      context,
      handlers,
      revoked: false,
      dirty: false,
      state: 'clean',
      onDirty,
    });
  }

  revoke(senderId: number) {
    const session = this.sessions.get(senderId);
    if (session) {
      session.revoked = true;
      session.state = 'closed';
    }
    this.sessions.delete(senderId);
  }

  revokePlugin(pluginId: string) {
    for (const [senderId, session] of this.sessions) {
      if (session.context.pluginId === pluginId) this.revoke(senderId);
    }
    for (const [token, session] of this.pooledSessions) {
      if (session.context.pluginId === pluginId) this.revokeToken(token);
    }
  }

  bindPooled(
    editorSessionToken: string,
    runtimeId: number,
    remoteSessionId: string,
    context: KnowledgeEditorSessionContext,
    handlers: KnowledgeEditorSessionHandlers,
    onDirty?: (dirty: boolean) => void
  ) {
    if (!this.validToken(editorSessionToken) || !this.validToken(remoteSessionId))
      throw new PluginApiError('INVALID_INPUT', 'KNOWLEDGE_EDITOR_TOKEN_INVALID');
    if (!this.issuedTokens.delete(editorSessionToken))
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_TOKEN_NOT_ISSUED');
    if (!Number.isSafeInteger(runtimeId) || runtimeId === 0)
      throw new PluginApiError('INVALID_INPUT', 'KNOWLEDGE_EDITOR_RUNTIME_INVALID');
    if (this.pooledSessions.has(editorSessionToken) || this.pooledByRemoteSession.has(remoteSessionId))
      throw new PluginApiError('OWNER_MISMATCH', 'KNOWLEDGE_EDITOR_SESSION_ALREADY_BOUND');
    const session: PooledBoundSession = {
      editorSessionToken,
      runtimeId,
      remoteSessionId,
      context,
      handlers,
      revoked: false,
      dirty: false,
      state: 'clean',
      onDirty,
    };
    this.pooledSessions.set(editorSessionToken, session);
    this.pooledByRemoteSession.set(remoteSessionId, editorSessionToken);
  }

  revokeToken(editorSessionToken: string) {
    this.issuedTokens.delete(editorSessionToken);
    const session = this.pooledSessions.get(editorSessionToken);
    if (!session) return;
    session.revoked = true;
    session.state = 'closed';
    this.pooledSessions.delete(editorSessionToken);
    this.pooledByRemoteSession.delete(session.remoteSessionId);
  }

  revokeRemoteSession(remoteSessionId: string) {
    const token = this.pooledByRemoteSession.get(remoteSessionId);
    if (token) this.revokeToken(token);
  }

  revokeRuntime(runtimeId: number) {
    for (const [token, session] of this.pooledSessions) {
      if (session.runtimeId === runtimeId) this.revokeToken(token);
    }
  }

  getContextForToken(editorSessionToken: string, runtimeId: number, remoteSessionId: string) {
    return this.requirePooled(editorSessionToken, runtimeId, remoteSessionId).context;
  }

  getContextForTokenRuntime(editorSessionToken: string, runtimeId: number) {
    return this.requirePooled(editorSessionToken, runtimeId).context;
  }

  getAssetMetadataForToken(editorSessionToken: string, runtimeId: number, remoteSessionId: string) {
    return this.requirePooled(editorSessionToken, runtimeId, remoteSessionId).handlers.getAssetMetadata();
  }

  getAssetMetadataForTokenRuntime(editorSessionToken: string, runtimeId: number) {
    return this.requirePooled(editorSessionToken, runtimeId).handlers.getAssetMetadata();
  }

  readWorkingAssetForToken(editorSessionToken: string, runtimeId: number) {
    return this.requirePooled(editorSessionToken, runtimeId).handlers.readWorkingAsset();
  }

  saveWorkingAssetForToken(
    editorSessionToken: string,
    runtimeId: number,
    input: Parameters<KnowledgeEditorSessionHandlers['saveWorkingAsset']>[0]
  ) {
    const session = this.requirePooled(editorSessionToken, runtimeId);
    if (!session.context.capabilities?.includes('save'))
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_SAVE_NOT_DECLARED');
    if (session.context.readOnly)
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_READ_ONLY');
    return this.runSave(session, input);
  }

  saveDerivedContentForToken(
    editorSessionToken: string,
    runtimeId: number,
    input: Parameters<KnowledgeEditorSessionHandlers['saveDerivedContent']>[0]
  ) {
    const session = this.requirePooled(editorSessionToken, runtimeId);
    if (!session.context.capabilities?.includes('derive'))
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_DERIVE_NOT_DECLARED');
    return session.handlers.saveDerivedContent(input);
  }

  exportFileForToken(
    editorSessionToken: string,
    runtimeId: number,
    input: Parameters<KnowledgeEditorSessionHandlers['exportFile']>[0]
  ) {
    const session = this.requirePooled(editorSessionToken, runtimeId);
    if (!session.context.capabilities?.includes('export'))
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_EXPORT_NOT_DECLARED');
    return session.handlers.exportFile(input);
  }

  setReadyForToken(
    editorSessionToken: string,
    runtimeId: number,
    input: Parameters<KnowledgeEditorSessionHandlers['setReady']>[0]
  ) {
    return this.requirePooled(editorSessionToken, runtimeId).handlers.setReady(input);
  }

  getSessionStateForToken(editorSessionToken: string, runtimeId: number): KnowledgeEditorSessionState {
    return this.requirePooled(editorSessionToken, runtimeId).state;
  }

  getSessionStateForRemoteSession(remoteSessionId: string): KnowledgeEditorSessionState {
    const token = this.pooledByRemoteSession.get(remoteSessionId);
    if (!token) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    return this.requirePooled(token, this.pooledSessions.get(token)?.runtimeId ?? 0, remoteSessionId).state;
  }

  requestCloseForToken(editorSessionToken: string, runtimeId: number): KnowledgeEditorCloseResult {
    return this.requestCloseSession(this.requirePooled(editorSessionToken, runtimeId));
  }

  requestCloseForRemoteSession(remoteSessionId: string): KnowledgeEditorCloseResult {
    const token = this.pooledByRemoteSession.get(remoteSessionId);
    if (!token) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    const session = this.pooledSessions.get(token);
    if (!session) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    return this.requestCloseSession(session);
  }

  forceCloseForToken(editorSessionToken: string, runtimeId: number) {
    this.requirePooled(editorSessionToken, runtimeId).state = 'closed';
    this.revokeToken(editorSessionToken);
  }

  forceCloseForRemoteSession(remoteSessionId: string) {
    const token = this.pooledByRemoteSession.get(remoteSessionId);
    if (!token) return;
    const session = this.pooledSessions.get(token);
    if (session) session.state = 'closed';
    this.revokeToken(token);
  }

  async setDirtyForToken(
    editorSessionToken: string,
    runtimeId: number,
    remoteSessionId: string,
    dirty: boolean
  ) {
    const session = this.requirePooled(editorSessionToken, runtimeId, remoteSessionId);
    this.updateDirty(session, dirty);
    session.onDirty?.(dirty);
    await session.handlers.setDirty(dirty);
  }

  setDirtyForTokenRuntime(editorSessionToken: string, runtimeId: number, dirty: boolean) {
    return this.setDirtyForToken(editorSessionToken, runtimeId, this.requirePooled(editorSessionToken, runtimeId).remoteSessionId, dirty);
  }

  private requireSession(senderId: number) {
    const session = this.sessions.get(senderId);
    if (!session || session.revoked)
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    return session;
  }

  getContext(senderId: number) {
    const { context } = this.requireSession(senderId);
    return {
      pageHandle: context.pageHandle,
      assetHandle: context.assetHandle,
      formatId: context.formatId,
      fileName: context.fileName,
      mimeType: context.mimeType,
      readOnly: context.readOnly,
      currentVersion: context.currentVersion,
    };
  }

  readWorkingAsset(senderId: number) { return this.requireSession(senderId).handlers.readWorkingAsset(); }
  getAssetMetadata(senderId: number) {
    return this.requireSession(senderId).handlers.getAssetMetadata();
  }
  saveWorkingAsset(senderId: number, input: Parameters<KnowledgeEditorSessionHandlers['saveWorkingAsset']>[0]) {
    const session = this.requireSession(senderId);
    if (!session.context.capabilities?.includes('save')) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_SAVE_NOT_DECLARED');
    if (session.context.readOnly) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_READ_ONLY');
    return this.runSave(session, input);
  }
  saveDerivedContent(senderId: number, input: Parameters<KnowledgeEditorSessionHandlers['saveDerivedContent']>[0]) {
    const session = this.requireSession(senderId);
    if (!session.context.capabilities?.includes('derive')) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_DERIVE_NOT_DECLARED');
    return session.handlers.saveDerivedContent(input);
  }
  exportFile(senderId: number, input: Parameters<KnowledgeEditorSessionHandlers['exportFile']>[0]) {
    const session = this.requireSession(senderId);
    if (!session.context.capabilities?.includes('export')) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_EXPORT_NOT_DECLARED');
    return session.handlers.exportFile(input);
  }
  async setDirty(senderId: number, dirty: boolean) {
    const session = this.requireSession(senderId);
    this.updateDirty(session, dirty);
    session.onDirty?.(dirty);
    await session.handlers.setDirty(dirty);
  }
  isDirty(senderId: number) { return this.requireSession(senderId).dirty; }
  setReady(senderId: number, input: { canEdit: boolean; canSave: boolean }) {
    return this.requireSession(senderId).handlers.setReady(input);
  }

  getSessionState(senderId: number): KnowledgeEditorSessionState {
    return this.requireSession(senderId).state;
  }

  requestClose(senderId: number): KnowledgeEditorCloseResult {
    return this.requestCloseSession(this.requireSession(senderId));
  }

  forceClose(senderId: number) {
    const session = this.requireSession(senderId);
    session.state = 'closed';
    this.revoke(senderId);
  }

  private requirePooled(editorSessionToken: string, runtimeId: number, remoteSessionId?: string) {
    const session = this.pooledSessions.get(editorSessionToken);
    if (!session || session.revoked)
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    if (
      session.runtimeId !== runtimeId ||
      (remoteSessionId !== undefined && session.remoteSessionId !== remoteSessionId)
    )
      throw new PluginApiError('OWNER_MISMATCH', 'KNOWLEDGE_EDITOR_SESSION_OWNER_MISMATCH');
    return session;
  }

  private updateDirty(session: BoundSession, dirty: boolean) {
    session.dirty = dirty;
    if (session.state !== 'saving' && session.state !== 'closing')
      session.state = dirty ? 'dirty' : 'clean';
  }

  private async runSave(
    session: BoundSession,
    input: Parameters<KnowledgeEditorSessionHandlers['saveWorkingAsset']>[0]
  ) {
    session.state = 'saving';
    try {
      const result = await session.handlers.saveWorkingAsset(input);
      session.dirty = false;
      session.state = 'clean';
      session.onDirty?.(false);
      await session.handlers.setDirty(false);
      return result;
    } catch (error) {
      if (error instanceof PluginApiError && error.code === 'VERSION_CONFLICT') {
        session.dirty = true;
        session.state = 'conflict';
      } else {
        session.state = session.dirty ? 'dirty' : 'clean';
      }
      throw error;
    }
  }

  private requestCloseSession(session: BoundSession): KnowledgeEditorCloseResult {
    if (session.state === 'closed') return { allowed: true, state: 'closed' };
    if (session.state === 'dirty' || session.state === 'saving' || session.state === 'conflict')
      return { allowed: false, state: session.state };
    session.state = 'closing';
    return { allowed: true, state: 'closing' };
  }

  private validToken(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
  }
}

export const knowledgeEditorSessions = new KnowledgeEditorSessionRegistry();
