import { emitKnowledgeEvent } from './events';
import { dialog } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { dbManager, JsDatabase } from '../../core/database';
import { appConfigManager } from '../app-config/manager';
import type { KnowledgePageDetail } from '@/contracts/knowledge';
import type { PluginKnowledgeEditorFormatContribution } from '@/contracts/plugin_host';
import type { KnowledgeEditorAssetMetadata } from '@guyantools/plugin-sdk';
import type { KnowledgeEditorSessionContext, KnowledgeEditorSessionHandlers } from '../plugin-host/knowledge_editor_sessions';
import { knowledgeAssetSaveCoordinator } from '../plugin-host/knowledge_asset_save_coordinator';
import { PluginApiError } from '../plugin-host/plugin_api_error';

type KnowledgeDb = JsDatabase & {
  getKnowledgePage: (pageId: string) => Promise<KnowledgePageDetail>;
  getKnowledgeAsset: (assetId: string) => Promise<{ id: string; hash: string; originalName: string; mimeType: string; extension: string; storagePath: string; sizeBytes: number }>;
  getLatestKnowledgeAssetVersion: (assetId: string) => Promise<{ id: string; version: number; hash: string; storagePath: string; sizeBytes: number }>;
  createKnowledgeAssetVersion: (input: { assetId: string; version: number; hash: string; storagePath: string; sizeBytes: number; metadataJson?: string }) => Promise<{ id: string; version: number; storagePath: string }>;
  hasKnowledgeAssetVersionStoragePath: (storagePath: string) => Promise<boolean>;
  updateKnowledgePage: (pageId: string, input: { contentMarkdown?: string; contentText?: string; propertiesJson?: string }) => Promise<KnowledgePageDetail>;
};
function db(): KnowledgeDb { return dbManager.getDatabase() as KnowledgeDb; }
function bytesFromBase64(value: string) { return Buffer.from(value, 'base64'); }
function base64FromBytes(value: Buffer) { return value.toString('base64'); }
function extensionOf(name: string, fallback: string) { return path.extname(name).toLowerCase() || fallback || ''; }
async function maxBytes() { const config = (await appConfigManager.getConfig()).features.knowledge; return Math.max(1, config.maxImportFileSizeMb) * 1024 * 1024; }
async function reconcileVersionDirectory(directory: string) {
  let entries: Array<{ name: string; isFile: () => boolean }>;
  try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const filePath = path.join(directory, entry.name);
    if (entry.name.endsWith('.tmp') || !(await db().hasKnowledgeAssetVersionStoragePath(filePath)))
      await fs.rm(filePath, { force: true });
  }
}

export function matchesKnowledgeEditorFormat(
  format: Pick<PluginKnowledgeEditorFormatContribution, 'extensions' | 'mimeTypes'>,
  asset: { extension: string; mimeType: string }
) {
  const extension = asset.extension.startsWith('.') ? asset.extension.toLowerCase() : '.' + asset.extension.toLowerCase();
  return (
    format.extensions.some((item) => item.toLowerCase() === extension) ||
    format.mimeTypes?.some((item) => item.toLowerCase() === asset.mimeType.toLowerCase()) === true
  );
}

export async function createKnowledgeEditorSession(input: { pluginId: string; editorId: string; formatId: string; pageId: string; assetId: string; format?: Pick<PluginKnowledgeEditorFormatContribution, 'extensions' | 'mimeTypes'>; readOnly?: boolean; capabilities?: string[] }): Promise<{ context: KnowledgeEditorSessionContext; handlers: KnowledgeEditorSessionHandlers }> {
  const page = await db().getKnowledgePage(input.pageId);
  if (page.page.pageType !== 'external_document' || page.page.sourceAssetId !== input.assetId) throw new Error('KNOWLEDGE_EDITOR_PAGE_ASSET_MISMATCH');
  const properties = page.page.propertiesJson ? JSON.parse(page.page.propertiesJson) as Record<string, unknown> : {};
  if (properties.pluginId && properties.pluginId !== input.pluginId) throw new Error('KNOWLEDGE_EDITOR_PLUGIN_MISMATCH');
  if (properties.editorId && properties.editorId !== input.editorId) throw new Error('KNOWLEDGE_EDITOR_ID_MISMATCH');
  if (properties.formatId && properties.formatId !== input.formatId) throw new Error('KNOWLEDGE_EDITOR_FORMAT_MISMATCH');
  const asset = await db().getKnowledgeAsset(input.assetId);
  if (input.format && !matchesKnowledgeEditorFormat(input.format, asset))
    throw new Error('KNOWLEDGE_EDITOR_FORMAT_MISMATCH');
  await reconcileVersionDirectory(path.join(path.dirname(asset.storagePath), '.versions'));
  let current: { id: string; version: number; hash: string; storagePath: string; sizeBytes: number };
  try { current = await db().getLatestKnowledgeAssetVersion(asset.id); } catch {
    const initial = await db().createKnowledgeAssetVersion({ assetId: asset.id, version: 1, hash: asset.hash, storagePath: asset.storagePath, sizeBytes: asset.sizeBytes, metadataJson: JSON.stringify({ source: 'initial-asset' }) });
    current = { ...initial, hash: asset.hash, sizeBytes: asset.sizeBytes };
  }
  let currentVersion = current.version;
  const context: KnowledgeEditorSessionContext = { pageHandle: input.pageId, assetHandle: asset.id, pluginId: input.pluginId, editorId: input.editorId, pageId: input.pageId, formatId: input.formatId, fileName: asset.originalName, mimeType: asset.mimeType, readOnly: input.readOnly === true, currentVersion, capabilities: input.capabilities };
  const handlers: KnowledgeEditorSessionHandlers = {
    getAssetMetadata: async (): Promise<KnowledgeEditorAssetMetadata> => {
      const latest = await db().getLatestKnowledgeAssetVersion(asset.id);
      currentVersion = latest.version;
      context.currentVersion = currentVersion;
      return {
        assetHandle: asset.id,
        fileName: asset.originalName,
        mimeType: asset.mimeType,
        extension: asset.extension,
        sizeBytes: latest.sizeBytes,
        hash: latest.hash,
        version: latest.version,
      };
    },
    readWorkingAsset: async () => { const latest = await db().getLatestKnowledgeAssetVersion(asset.id); currentVersion = latest.version; return { bytesBase64: base64FromBytes(await fs.readFile(latest.storagePath)), fileName: asset.originalName, mimeType: asset.mimeType, version: currentVersion }; },
    saveWorkingAsset: async (payload) => knowledgeAssetSaveCoordinator.run(asset.id, async () => {
      const latest = await db().getLatestKnowledgeAssetVersion(asset.id);
      if (latest.version !== payload.expectedVersion)
        throw new PluginApiError('VERSION_CONFLICT', 'KNOWLEDGE_EDITOR_VERSION_CONFLICT', {
          assetHandle: asset.id,
          expectedVersion: payload.expectedVersion,
          actualVersion: latest.version,
          actualHash: latest.hash,
        });
      const bytes = bytesFromBase64(payload.bytesBase64);
      if (!bytes.length) throw new Error('KNOWLEDGE_EDITOR_EMPTY_ASSET');
      if (bytes.length > await maxBytes()) throw new Error('KNOWLEDGE_EDITOR_ASSET_TOO_LARGE');
      const hash = createHash('sha256').update(bytes).digest('hex');
      if (latest.hash === hash) {
        currentVersion = latest.version;
        context.currentVersion = currentVersion;
        return { assetHandle: asset.id, version: latest.version, hash };
      }
      const extension = extensionOf(payload.fileName ?? asset.originalName, asset.extension);
      const versionDir = path.join(path.dirname(asset.storagePath), '.versions');
      await fs.mkdir(versionDir, { recursive: true });
      const finalPath = path.join(versionDir, String(latest.version + 1) + '-' + hash + '-' + randomUUID() + extension);
      const tempPath = finalPath + '.' + randomUUID() + '.tmp';
      await fs.writeFile(tempPath, bytes, { flag: 'wx' });
      try {
        await fs.rename(tempPath, finalPath);
        const next = await db().createKnowledgeAssetVersion({ assetId: asset.id, version: latest.version + 1, hash, storagePath: finalPath, sizeBytes: bytes.length, metadataJson: JSON.stringify({ pluginId: input.pluginId, editorId: input.editorId, formatId: input.formatId }) });
        if (next.storagePath !== finalPath) await fs.rm(finalPath, { force: true });
        currentVersion = next.version; context.currentVersion = currentVersion;
        if (next.storagePath === finalPath) emitKnowledgeEvent('knowledge.updated', input.pageId);
        return { assetHandle: asset.id, version: next.version, hash };
      } catch (error) { await fs.rm(tempPath, { force: true }).catch((): void => undefined); await fs.rm(finalPath, { force: true }).catch((): void => undefined); throw error; }
    }),
    saveDerivedContent: async (derived) => knowledgeAssetSaveCoordinator.run(asset.id, async () => {
      const latest = await db().getLatestKnowledgeAssetVersion(asset.id);
      if (derived.expectedVersion !== undefined && latest.version !== derived.expectedVersion)
        throw new PluginApiError('VERSION_CONFLICT', 'KNOWLEDGE_EDITOR_VERSION_CONFLICT', {
          assetHandle: asset.id,
          expectedVersion: derived.expectedVersion,
          actualVersion: latest.version,
          actualHash: latest.hash,
        });
      const nextProperties = {
        ...properties,
        schema: 'guyantools.external-editor-page',
        version: 1,
        pluginId: input.pluginId,
        editorId: input.editorId,
        formatId: input.formatId,
        originalAssetId: asset.id,
        workingAssetId: asset.id,
        currentVersion: latest.version,
        derivedText: derived.contentText,
        derivedMarkdown: derived.contentMarkdown,
        pluginSchemaVersion: derived.pluginSchemaVersion,
        updatedAt: new Date().toISOString(),
      };
      await db().updateKnowledgePage(input.pageId, {
        contentText: derived.contentText,
        contentMarkdown: derived.contentMarkdown ?? '',
        propertiesJson: JSON.stringify(nextProperties),
      });
      currentVersion = latest.version;
      context.currentVersion = currentVersion;
      emitKnowledgeEvent('knowledge.updated', input.pageId);
    }),
    exportFile: async (payload) => { const result = await dialog.showSaveDialog({ defaultPath: payload.fileName, filters: [{ name: payload.mimeType, extensions: [path.extname(payload.fileName).replace('.', '') || 'bin'] }] }); if (result.canceled || !result.filePath) return ''; await fs.writeFile(result.filePath, bytesFromBase64(payload.bytesBase64)); return path.basename(result.filePath); },
    setDirty: async () => undefined,
    setReady: async () => undefined,
  };
  return { context, handlers };
}
