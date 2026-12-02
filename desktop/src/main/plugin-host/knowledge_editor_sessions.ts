import { PluginApiError } from './plugin_api_error';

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
  onDirty?: (dirty: boolean) => void;
}

export class KnowledgeEditorSessionRegistry {
  private readonly sessions = new Map<number, BoundSession>();

  bind(
    senderId: number,
    context: KnowledgeEditorSessionContext,
    handlers: KnowledgeEditorSessionHandlers,
    onDirty?: (dirty: boolean) => void
  ) {
    this.sessions.set(senderId, { context, handlers, revoked: false, dirty: false, onDirty });
  }

  revoke(senderId: number) {
    const session = this.sessions.get(senderId);
    if (session) session.revoked = true;
    this.sessions.delete(senderId);
  }

  revokePlugin(pluginId: string) {
    for (const [senderId, session] of this.sessions) {
      if (session.context.pluginId === pluginId) this.revoke(senderId);
    }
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
  saveWorkingAsset(senderId: number, input: Parameters<KnowledgeEditorSessionHandlers['saveWorkingAsset']>[0]) {
    const session = this.requireSession(senderId);
    if (!session.context.capabilities?.includes('save')) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_SAVE_NOT_DECLARED');
    if (session.context.readOnly) throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_READ_ONLY');
    return session.handlers.saveWorkingAsset(input);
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
    session.dirty = dirty;
    session.onDirty?.(dirty);
    await session.handlers.setDirty(dirty);
  }
  isDirty(senderId: number) { return this.requireSession(senderId).dirty; }
  setReady(senderId: number, input: { canEdit: boolean; canSave: boolean }) {
    return this.requireSession(senderId).handlers.setReady(input);
  }
}

export const knowledgeEditorSessions = new KnowledgeEditorSessionRegistry();
