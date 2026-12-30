import { dbManager, JsDatabase } from '@/core/database';
import type {
  CreateKnowledgePagePayload,
  KnowledgeLibrary,
  KnowledgePageDetail,
  KnowledgeNode,
  KnowledgeSearchPayload,
  KnowledgeSpace,
  UpdateKnowledgePagePayload,
} from '@/contracts/knowledge';
import type { PluginRuntimeContext } from '@/contracts/plugin_host';
import type {
  PluginKnowledgeCreatePageInput,
  PluginKnowledgeLibrary,
  PluginKnowledgePage,
  PluginKnowledgeNode,
  PluginKnowledgeSearchInput,
  PluginKnowledgeSearchResult,
  PluginKnowledgeSpace,
  PluginKnowledgeUpdatePageInput,
} from '@guyantools/plugin-sdk';
import { emitKnowledgeEvent } from '../knowledge/events';
import { PluginContextGuard } from './context_guard';
import { PluginApiError } from './plugin_api_error';
import { ScopedHandleStore } from './scoped_handles';

type KnowledgeDatabase = JsDatabase & {
  listKnowledgeLibraries: () => Promise<KnowledgeLibrary[]>;
  listKnowledgeSpaces: (libraryId?: string) => Promise<KnowledgeSpace[]>;
  listKnowledgeTree: (input?: { libraryId?: string; spaceId?: string; parentId?: string }) => Promise<KnowledgeNode[]>;
  searchKnowledge: (input: KnowledgeSearchPayload) => Promise<any[]>;
  getKnowledgePage: (pageId: string) => Promise<KnowledgePageDetail>;
  createKnowledgePage: (input: CreateKnowledgePagePayload) => Promise<KnowledgePageDetail>;
  updateKnowledgePage: (pageId: string, input: UpdateKnowledgePagePayload) => Promise<KnowledgePageDetail>;
  deleteKnowledgeNode: (nodeId: string) => Promise<void>;
};

const db = () => dbManager.getDatabase() as KnowledgeDatabase;

function boundedText(value: unknown, name: string, max: number) {
  if (typeof value !== 'string' || value.length > max) {
    throw new PluginApiError('INVALID_INPUT', `PLUGIN_${name.toUpperCase()}_INVALID`);
  }
  return value;
}

export class KnowledgeHostService {
  private readonly handles = new ScopedHandleStore();

  constructor(private readonly guard = new PluginContextGuard()) {}

  private read(context: PluginRuntimeContext) {
    this.guard.requirePermission(context, 'knowledge.read');
  }

  private write(context: PluginRuntimeContext) {
    this.guard.requirePermission(context, 'knowledge.write');
  }

  private library(context: PluginRuntimeContext, handle: unknown) {
    return this.handles.resolve(context.pluginId, handle, 'knowledge.library');
  }

  private space(context: PluginRuntimeContext, handle: unknown) {
    return this.handles.resolve(context.pluginId, handle, 'knowledge.space');
  }

  private page(context: PluginRuntimeContext, handle: unknown) {
    return this.handles.resolve(context.pluginId, handle, 'knowledge.page');
  }

  private node(context: PluginRuntimeContext, handle: unknown) {
    return this.handles.resolve(context.pluginId, handle, 'knowledge.node');
  }

  private mapLibrary(pluginId: string, value: KnowledgeLibrary): PluginKnowledgeLibrary {
    return {
      handle: this.handles.issue(pluginId, 'knowledge.library', value.id),
      name: value.name,
      description: value.description,
      isDefault: value.isDefault,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
    };
  }

  private mapSpace(pluginId: string, value: KnowledgeSpace): PluginKnowledgeSpace {
    return {
      handle: this.handles.issue(pluginId, 'knowledge.space', value.id),
      libraryHandle: this.handles.issue(pluginId, 'knowledge.library', value.libraryId),
      name: value.name,
      description: value.description,
      icon: value.icon,
      color: value.color,
      sortOrder: value.sortOrder,
    };
  }

  private mapPage(pluginId: string, detail: KnowledgePageDetail): PluginKnowledgePage {
    return {
      handle: this.handles.issue(pluginId, 'knowledge.page', detail.node.id),
      title: detail.node.title,
      pageType: detail.page.pageType,
      contentMarkdown: detail.page.contentMarkdown,
      contentText: detail.page.contentText,
      propertiesJson: detail.page.propertiesJson,
      createdAt: detail.page.createdAt,
      updatedAt: detail.page.updatedAt,
    };
  }

  async listLibraries(context: PluginRuntimeContext) {
    this.read(context);
    return (await db().listKnowledgeLibraries()).map((item) => this.mapLibrary(context.pluginId, item));
  }

  async listSpaces(context: PluginRuntimeContext, libraryHandle: unknown) {
    this.read(context);
    const libraryId = this.library(context, libraryHandle);
    return (await db().listKnowledgeSpaces(libraryId)).map((item) => this.mapSpace(context.pluginId, item));
  }

  async search(context: PluginRuntimeContext, input: PluginKnowledgeSearchInput) {
    this.read(context);
    const query = boundedText(input?.query, 'knowledge_query', 500).trim();
    if (!query) return [] satisfies PluginKnowledgeSearchResult[];
    const payload: KnowledgeSearchPayload = {
      query,
      limit: Math.min(Math.max(Number.isSafeInteger(input.limit) ? input.limit! : 20, 1), 50),
    };
    if (input.libraryHandle !== undefined) payload.libraryId = this.library(context, input.libraryHandle);
    if (input.spaceHandle !== undefined) payload.spaceId = this.space(context, input.spaceHandle);
    const results = await db().searchKnowledge(payload);
    return results.map((item) => ({
      handle: this.handles.issue(context.pluginId, `knowledge.${item.sourceType}`, item.sourceId),
      sourceType: item.sourceType,
      title: item.title,
      snippet: item.snippet,
      score: item.score,
      updatedAt: item.updatedAt,
    })) satisfies PluginKnowledgeSearchResult[];
  }

  async listNodes(
    context: PluginRuntimeContext,
    input?: { libraryHandle?: string; spaceHandle?: string; parentHandle?: string }
  ): Promise<PluginKnowledgeNode[]> {
    this.read(context);
    const rows = await db().listKnowledgeTree({
      libraryId: input?.libraryHandle === undefined ? undefined : this.library(context, input.libraryHandle),
      spaceId: input?.spaceHandle === undefined ? undefined : this.space(context, input.spaceHandle),
      parentId: input?.parentHandle === undefined ? undefined : this.node(context, input.parentHandle),
    });
    return rows.map((item) => ({
      handle: this.handles.issue(context.pluginId, 'knowledge.node', item.id),
      parentHandle: item.parentId === undefined ? undefined : this.handles.issue(context.pluginId, 'knowledge.node', item.parentId),
      title: item.title,
      nodeType: item.nodeType,
      sortOrder: item.sortOrder,
      isArchived: item.isArchived,
      isFavorite: item.isFavorite,
      updatedAt: item.updatedAt,
    }));
  }

  async readPage(context: PluginRuntimeContext, handle: unknown) {
    this.read(context);
    const pageId = this.page(context, handle);
    return this.mapPage(context.pluginId, await db().getKnowledgePage(pageId));
  }

  async createPage(context: PluginRuntimeContext, input: PluginKnowledgeCreatePageInput) {
    this.write(context);
    const title = boundedText(input?.title, 'knowledge_title', 200).trim();
    if (!title) throw new PluginApiError('INVALID_INPUT', 'PLUGIN_KNOWLEDGE_TITLE_INVALID');
    const payload: CreateKnowledgePagePayload = {
      title,
      libraryId: this.library(context, input.libraryHandle),
      spaceId: input.spaceHandle === undefined ? undefined : this.space(context, input.spaceHandle),
      parentId: input.parentHandle === undefined ? undefined : this.page(context, input.parentHandle),
      pageType: input.pageType,
      contentMarkdown: input.contentMarkdown,
      contentText: input.contentText,
      propertiesJson: input.propertiesJson,
    };
    const result = await db().createKnowledgePage(payload);
    emitKnowledgeEvent('knowledge.created', result.node.id);
    return this.mapPage(context.pluginId, result);
  }

  async updatePage(context: PluginRuntimeContext, handle: unknown, input: PluginKnowledgeUpdatePageInput) {
    this.write(context);
    const pageId = this.page(context, handle);
    const payload: UpdateKnowledgePagePayload = {
      title: input.title === undefined ? undefined : boundedText(input.title, 'knowledge_title', 200),
      contentMarkdown: input.contentMarkdown,
      contentText: input.contentText,
      propertiesJson: input.propertiesJson,
    };
    const result = await db().updateKnowledgePage(pageId, payload);
    emitKnowledgeEvent('knowledge.updated', result.node.id);
    return this.mapPage(context.pluginId, result);
  }

  async deletePage(context: PluginRuntimeContext, handle: unknown) {
    this.write(context);
    const pageId = this.page(context, handle);
    await db().deleteKnowledgeNode(pageId);
    emitKnowledgeEvent('knowledge.deleted', pageId);
  }

  async deleteNode(context: PluginRuntimeContext, handle: unknown) {
    this.write(context);
    const nodeId = this.node(context, handle);
    await db().deleteKnowledgeNode(nodeId);
    emitKnowledgeEvent('knowledge.deleted', nodeId);
  }

  clearPlugin(pluginId: string) {
    this.handles.clearPlugin(pluginId);
  }
}
