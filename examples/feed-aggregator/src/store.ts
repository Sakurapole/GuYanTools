import { computed, reactive } from 'vue';
import type {
  NotificationPayload,
  PluginRuntimeApi,
  PluginRuntimeContext,
  PluginWidgetView,
} from '@guyantools/plugin-sdk';
import {
  DEFAULT_PREFERENCES,
  MAX_REFRESH_INTERVAL_MINUTES,
  SOURCE_COLORS,
  type AggregatorPreferences,
  type DiscoveredFeed,
  type FeedItem,
  type FeedSource,
  type FeedRule,
  type SavedFeedView,
  type ParsedArticle,
  type SortMode,
  type SourceFetchResult,
  type TestScrapeResult,
} from './types';
import {
  fetchAndParseSource,
  formatFetchError,
  testScrapeSource,
  validateSourceUrl,
} from './fetcher';
import { buildItemId, formatRelativeTime, stableHash } from './parsers/text';
import { exportSourcesToOpml, importSourcesFromOpml } from './parsers/opml';
import { migrateFeedBackup, serializeFeedBackup } from './backup';

const STORAGE_KEY_SOURCES = 'feed.sources.v1';
const STORAGE_KEY_ITEMS = 'feed.items.v1';
const STORAGE_KEY_LAYOUT = 'feed.layout.v1';
const STORAGE_KEY_RULES = 'feed.rules.v1';
const STORAGE_KEY_VIEWS = 'feed.views.v1';
const MAX_TOTAL_ITEMS = 600;
const REFRESH_CONCURRENCY = 3;
const MAX_RETRIES = 2;
const RETRY_BASE_MS = 1_000;

type RefreshTrigger = 'manual' | 'batch' | 'scheduled' | 'test';

function normalizeRefreshInterval(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_REFRESH_INTERVAL_MINUTES
    ? value
    : undefined;
}

function setNextRefresh(source: FeedSource, now = Date.now(), scheduledAt = now) {
  if (!source.enabled || source.refreshIntervalMinutes === undefined) {
    source.nextRefreshAt = undefined;
    return;
  }
  const intervalMs = source.refreshIntervalMinutes * 60_000;
  const elapsedIntervals = Math.floor((now - scheduledAt) / intervalMs);
  source.nextRefreshAt = scheduledAt + (elapsedIntervals + 1) * intervalMs;
}

function removeUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => removeUndefined(item)).filter((item) => item !== undefined) as T;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, removeUndefined(item)])
    ) as T;
  }
  return value;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function normalizeSortMode(value: unknown): SortMode {
  if (value === 'newest' || value === 'unread-first' || value === 'source') return value;
  return DEFAULT_PREFERENCES.defaultSort;
}

function sanitizeSource(raw: unknown, index: number): FeedSource | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const url = typeof obj.url === 'string' ? obj.url.trim() : '';
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!url || !name) return null;
  const kind =
    obj.kind === 'rss' || obj.kind === 'web-html' || obj.kind === 'web-json' ? obj.kind : 'rss';
  return {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `src-${stableHash(url)}-${index}`,
    name,
    kind,
    url,
    siteUrl: typeof obj.siteUrl === 'string' && obj.siteUrl.trim() ? obj.siteUrl.trim() : undefined,
    category:
      typeof obj.category === 'string' && obj.category.trim() ? obj.category.trim() : '默认分组',
    folder: typeof obj.folder === 'string' && obj.folder.trim() ? obj.folder.trim() : undefined,
    color:
      typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color)
        ? obj.color
        : SOURCE_COLORS[index % SOURCE_COLORS.length],
    enabled: obj.enabled !== false,
    refreshIntervalMinutes: normalizeRefreshInterval(obj.refreshIntervalMinutes),
    nextRefreshAt:
      typeof obj.nextRefreshAt === 'number' && Number.isFinite(obj.nextRefreshAt)
        ? obj.nextRefreshAt
        : undefined,
    description: typeof obj.description === 'string' ? obj.description : undefined,
    userAgent:
      typeof obj.userAgent === 'string' && obj.userAgent.trim() ? obj.userAgent.trim() : undefined,
    request:
      obj.request && typeof obj.request === 'object'
        ? {
            headers: Object.fromEntries(
              Object.entries(
                ((obj.request as Record<string, unknown>).headers ?? {}) as Record<string, unknown>
              )
                .filter(
                  ([key, value]) =>
                    ['accept', 'accept-language', 'referer', 'user-agent'].includes(
                      key.toLowerCase()
                    ) &&
                    typeof value === 'string' &&
                    value.trim()
                )
                .map(([key, value]) => [key, String(value).trim()])
            ),
            queryParams: Object.fromEntries(
              Object.entries(
                ((obj.request as Record<string, unknown>).queryParams ?? {}) as Record<
                  string,
                  unknown
                >
              )
                .filter(([, value]) => typeof value === 'string' && value.trim())
                .map(([key, value]) => [key, String(value).trim()])
            ),
            pagination:
              (obj.request as Record<string, unknown>).pagination &&
              typeof (obj.request as Record<string, unknown>).pagination === 'object'
                ? {
                    nextUrlPath: String(
                      (
                        (obj.request as Record<string, unknown>).pagination as Record<
                          string,
                          unknown
                        >
                      ).nextUrlPath ?? ''
                    ),
                    nextSelector: String(
                      (
                        (obj.request as Record<string, unknown>).pagination as Record<
                          string,
                          unknown
                        >
                      ).nextSelector ?? ''
                    ),
                    maxPages: Number(
                      (
                        (obj.request as Record<string, unknown>).pagination as Record<
                          string,
                          unknown
                        >
                      ).maxPages ?? 1
                    ),
                  }
                : undefined,
          }
        : undefined,
    htmlConfig:
      kind === 'web-html' && obj.htmlConfig && typeof obj.htmlConfig === 'object'
        ? {
            mode:
              (obj.htmlConfig as Record<string, unknown>).mode === 'selector' ? 'selector' : 'auto',
            listSelector: String((obj.htmlConfig as Record<string, unknown>).listSelector ?? ''),
            titleSelector: String((obj.htmlConfig as Record<string, unknown>).titleSelector ?? ''),
            linkSelector: String((obj.htmlConfig as Record<string, unknown>).linkSelector ?? ''),
            linkAttr: String((obj.htmlConfig as Record<string, unknown>).linkAttr ?? 'href'),
            summarySelector: String(
              (obj.htmlConfig as Record<string, unknown>).summarySelector ?? ''
            ),
            timeSelector: String((obj.htmlConfig as Record<string, unknown>).timeSelector ?? ''),
            authorSelector: String(
              (obj.htmlConfig as Record<string, unknown>).authorSelector ?? ''
            ),
            includePattern: String(
              (obj.htmlConfig as Record<string, unknown>).includePattern ?? ''
            ),
            excludePattern: String(
              (obj.htmlConfig as Record<string, unknown>).excludePattern ?? ''
            ),
          }
        : undefined,
    jsonConfig:
      kind === 'web-json' && obj.jsonConfig && typeof obj.jsonConfig === 'object'
        ? {
            itemsPath: String((obj.jsonConfig as Record<string, unknown>).itemsPath ?? ''),
            titlePath: String((obj.jsonConfig as Record<string, unknown>).titlePath ?? 'title'),
            linkPath: String((obj.jsonConfig as Record<string, unknown>).linkPath ?? ''),
            linkTemplate: String((obj.jsonConfig as Record<string, unknown>).linkTemplate ?? ''),
            summaryPath: String((obj.jsonConfig as Record<string, unknown>).summaryPath ?? ''),
            timePath: String((obj.jsonConfig as Record<string, unknown>).timePath ?? ''),
            authorPath: String((obj.jsonConfig as Record<string, unknown>).authorPath ?? ''),
            imagePath: String((obj.jsonConfig as Record<string, unknown>).imagePath ?? ''),
            mediaPath: String((obj.jsonConfig as Record<string, unknown>).mediaPath ?? ''),
          }
        : undefined,
    lastFetchedAt: typeof obj.lastFetchedAt === 'number' ? obj.lastFetchedAt : undefined,
    lastStatus: obj.lastStatus === 'ok' || obj.lastStatus === 'error' ? obj.lastStatus : 'idle',
    lastError: typeof obj.lastError === 'string' ? obj.lastError : undefined,
    lastSuccessAt: typeof obj.lastSuccessAt === 'number' ? obj.lastSuccessAt : undefined,
    lastFailureAt: typeof obj.lastFailureAt === 'number' ? obj.lastFailureAt : undefined,
    lastStatusCode: typeof obj.lastStatusCode === 'number' ? obj.lastStatusCode : undefined,
    lastDurationMs: typeof obj.lastDurationMs === 'number' ? obj.lastDurationMs : undefined,
    lastFetchedCount: typeof obj.lastFetchedCount === 'number' ? obj.lastFetchedCount : undefined,
    lastAddedCount: typeof obj.lastAddedCount === 'number' ? obj.lastAddedCount : undefined,
    consecutiveFailures:
      typeof obj.consecutiveFailures === 'number' && obj.consecutiveFailures > 0
        ? Math.floor(obj.consecutiveFailures)
        : 0,
    retryCount:
      typeof obj.retryCount === 'number' && obj.retryCount > 0 ? Math.floor(obj.retryCount) : 0,
    nextRetryAt: typeof obj.nextRetryAt === 'number' ? obj.nextRetryAt : undefined,
    etag: typeof obj.etag === 'string' && obj.etag ? obj.etag : undefined,
    lastModified:
      typeof obj.lastModified === 'string' && obj.lastModified ? obj.lastModified : undefined,
    itemCount: typeof obj.itemCount === 'number' ? obj.itemCount : 0,
    discoveredFeeds: Array.isArray(obj.discoveredFeeds)
      ? (obj.discoveredFeeds as DiscoveredFeed[]).filter(
          (f) => f && typeof f.url === 'string' && typeof f.title === 'string'
        )
      : undefined,
  };
}

function sanitizeItem(raw: unknown): FeedItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    typeof obj.sourceId !== 'string' ||
    typeof obj.title !== 'string'
  ) {
    return null;
  }
  const sourceKind =
    obj.sourceKind === 'rss' || obj.sourceKind === 'web-html' || obj.sourceKind === 'web-json'
      ? obj.sourceKind
      : 'rss';
  return {
    id: obj.id,
    sourceId: obj.sourceId,
    sourceName: typeof obj.sourceName === 'string' ? obj.sourceName : obj.sourceId,
    sourceKind,
    sourceColor: typeof obj.sourceColor === 'string' ? obj.sourceColor : SOURCE_COLORS[0],
    title: obj.title,
    url: typeof obj.url === 'string' ? obj.url : '',
    summary: typeof obj.summary === 'string' ? obj.summary : '',
    content: typeof obj.content === 'string' ? obj.content : '',
    contentFormat: obj.contentFormat === 'text' ? 'text' : undefined,
    imageUrl: typeof obj.imageUrl === 'string' && obj.imageUrl ? obj.imageUrl : undefined,
    media: Array.isArray(obj.media)
      ? obj.media
          .filter(
            (entry) =>
              entry &&
              typeof entry === 'object' &&
              typeof (entry as Record<string, unknown>).url === 'string'
          )
          .map((entry) => {
            const record = entry as Record<string, unknown>;
            const length = Number(record.length);
            return {
              url: String(record.url),
              type: typeof record.type === 'string' ? record.type : undefined,
              length: Number.isFinite(length) && length > 0 ? length : undefined,
              title: typeof record.title === 'string' ? record.title : undefined,
            };
          })
          .slice(0, 8)
      : [],
    tags: Array.isArray(obj.tags)
      ? obj.tags
          .map((tag) => String(tag).trim())
          .filter(Boolean)
          .slice(0, 12)
      : [],
    important: obj.important === true,
    author: typeof obj.author === 'string' && obj.author ? obj.author : undefined,
    publishedAt:
      typeof obj.publishedAt === 'number' && Number.isFinite(obj.publishedAt) ? obj.publishedAt : 0,
    categories: Array.isArray(obj.categories)
      ? obj.categories
          .map((c) => String(c))
          .filter(Boolean)
          .slice(0, 6)
      : [],
    read: Boolean(obj.read),
    starred: Boolean(obj.starred),
    fetchedAt:
      typeof obj.fetchedAt === 'number' && Number.isFinite(obj.fetchedAt) ? obj.fetchedAt : 0,
  };
}

export type SourceInput = Omit<
  FeedSource,
  | 'id'
  | 'lastStatus'
  | 'itemCount'
  | 'lastFetchedAt'
  | 'lastError'
  | 'discoveredFeeds'
  | 'nextRefreshAt'
> & {
  id?: string;
};

export function createAggregatorStore(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  const state = reactive({
    hydrated: false,
    hydrating: false,
    refreshingAll: false,
    networkOnline: true,
    lastGlobalRefreshAt: 0,
    statusBanner: '',
    errorBanner: '',
    storageWarning: '',
    sources: [] as FeedSource[],
    items: [] as FeedItem[],
    preferences: { ...DEFAULT_PREFERENCES } as AggregatorPreferences,
    rules: [] as FeedRule[],
    savedViews: [] as SavedFeedView[],
    layout: {
      sidebarCollapsed: false,
      listCollapsed: false,
    },
  });

  let hydratePromise: Promise<void> | null = null;
  const cleanups: Array<() => void> = [];
  const sourceRefreshes = new Map<string, Promise<SourceFetchResult>>();

  const hasPermission = (perm: string) => context.permissions.includes(perm);

  const unreadCountBySource = computed(() => {
    const counts: Record<string, number> = {};
    for (const item of state.items) {
      if (!item.read) {
        counts[item.sourceId] = (counts[item.sourceId] ?? 0) + 1;
      }
    }
    return counts;
  });

  const totalCountBySource = computed(() => {
    const counts: Record<string, number> = {};
    for (const item of state.items) {
      counts[item.sourceId] = (counts[item.sourceId] ?? 0) + 1;
    }
    return counts;
  });

  const enabledSourceIds = computed(
    () => new Set(state.sources.filter((source) => source.enabled).map((source) => source.id))
  );

  const totalUnreadCount = computed(() => {
    const enabledIds = enabledSourceIds.value;
    let total = 0;
    for (const item of state.items) {
      if (!item.read && enabledIds.has(item.sourceId)) total += 1;
    }
    return total;
  });

  const latestWidgetItems = computed(() => {
    const enabledIds = enabledSourceIds.value;
    return state.items
      .filter((item) => enabledIds.has(item.sourceId))
      .sort((a, b) => b.publishedAt - a.publishedAt || b.fetchedAt - a.fetchedAt);
  });

  const starredCount = computed(() => state.items.filter((i) => i.starred).length);

  function syncSourceCounts() {
    const counts: Record<string, number> = {};
    for (const item of state.items) {
      counts[item.sourceId] = (counts[item.sourceId] ?? 0) + 1;
    }
    for (const source of state.sources) {
      source.itemCount = counts[source.id] ?? 0;
    }
  }

  function applySettingsRecord(record: Record<string, unknown> | null | undefined) {
    if (!record || typeof record !== 'object') return;
    state.preferences = {
      fetchTimeoutSec: clampNumber(
        record.fetchTimeoutSec,
        DEFAULT_PREFERENCES.fetchTimeoutSec,
        3,
        60
      ),
      maxItemsPerSource: clampNumber(
        record.maxItemsPerSource,
        DEFAULT_PREFERENCES.maxItemsPerSource,
        10,
        200
      ),
      pageSize: clampNumber(record.pageSize, DEFAULT_PREFERENCES.pageSize, 6, 24),
      defaultSort: normalizeSortMode(record.defaultSort),
      showExcerpt:
        record.showExcerpt === undefined
          ? DEFAULT_PREFERENCES.showExcerpt
          : Boolean(record.showExcerpt),
      markReadOnOpen:
        record.markReadOnOpen === undefined
          ? DEFAULT_PREFERENCES.markReadOnOpen
          : Boolean(record.markReadOnOpen),
    };
  }

  async function persistSources() {
    if (signal.aborted || !hasPermission('storage.self')) return;
    try {
      const snapshot = removeUndefined(
        state.sources.map((s) => ({
          ...s,
          lastStatus: s.lastStatus === 'fetching' ? 'idle' : s.lastStatus,
          htmlConfig: s.htmlConfig ? { ...s.htmlConfig } : undefined,
          jsonConfig: s.jsonConfig ? { ...s.jsonConfig } : undefined,
          discoveredFeeds: s.discoveredFeeds ? s.discoveredFeeds.map((f) => ({ ...f })) : undefined,
        }))
      );
      await api.storage.set(STORAGE_KEY_SOURCES, snapshot);
      state.storageWarning = '';
    } catch (error) {
      state.storageWarning = `配置未持久保存：${error instanceof Error ? error.message : String(error)}`;
    }
  }

  async function persistItems() {
    if (signal.aborted || !hasPermission('storage.self')) return;
    try {
      const snapshot = removeUndefined(
        state.items.slice(0, MAX_TOTAL_ITEMS).map((item) => ({
          ...item,
          categories: [...item.categories],
        }))
      );
      await api.storage.set(STORAGE_KEY_ITEMS, snapshot);
      state.storageWarning = '';
    } catch (error) {
      state.storageWarning = `文章缓存未持久保存：${error instanceof Error ? error.message : String(error)}`;
    }
  }

  async function persistRulesAndViews() {
    if (signal.aborted || !hasPermission('storage.self')) return;
    await Promise.all([
      api.storage.set(STORAGE_KEY_RULES, removeUndefined(state.rules)),
      api.storage.set(STORAGE_KEY_VIEWS, removeUndefined(state.savedViews)),
    ]);
  }

  async function setPanelCollapsed(panel: keyof typeof state.layout, collapsed: boolean) {
    if (state.layout[panel] === collapsed || signal.aborted) return;
    state.layout[panel] = collapsed;
    if (!hasPermission('storage.self')) return;
    try {
      await api.storage.set(STORAGE_KEY_LAYOUT, { ...state.layout });
    } catch (error) {
      state.storageWarning = `界面布局未能保存：${error instanceof Error ? error.message : String(error)}`;
    }
  }

  async function hydrate(): Promise<void> {
    if (state.hydrated) return;
    if (hydratePromise) return hydratePromise;
    state.hydrating = true;
    hydratePromise = (async () => {
      try {
        if (hasPermission('settings.self')) {
          try {
            const settings = await api.settings.list();
            applySettingsRecord(settings);
          } catch {
            // 读取宿主设置失败时保持默认值
          }
        }

        if (hasPermission('storage.self')) {
          try {
            const rawSources = await api.storage.get(STORAGE_KEY_SOURCES);
            if (Array.isArray(rawSources)) {
              state.sources = rawSources
                .map((item, idx) => sanitizeSource(item, idx))
                .filter((s): s is FeedSource => s !== null);
            }

            const rawItems = await api.storage.get(STORAGE_KEY_ITEMS);
            if (Array.isArray(rawItems)) {
              state.items = rawItems
                .map((item) => sanitizeItem(item))
                .filter((i): i is FeedItem => i !== null);
            }
            const layout = await api.storage.get(STORAGE_KEY_LAYOUT);
            if (layout && typeof layout === 'object') {
              const saved = layout as Partial<typeof state.layout>;
              state.layout.sidebarCollapsed = saved.sidebarCollapsed === true;
              state.layout.listCollapsed = saved.listCollapsed === true;
            }
            const rawRules = await api.storage.get(STORAGE_KEY_RULES);
            if (Array.isArray(rawRules)) state.rules = rawRules as FeedRule[];
            const rawViews = await api.storage.get(STORAGE_KEY_VIEWS);
            if (Array.isArray(rawViews)) state.savedViews = rawViews as SavedFeedView[];
          } catch (error) {
            state.storageWarning = `未能读取本地存储：${error instanceof Error ? error.message : String(error)}`;
          }
        } else {
          state.storageWarning = '未授予 storage.self 权限，当前信息源与文章缓存仅在本次会话保留。';
        }

        syncSourceCounts();
        state.lastGlobalRefreshAt = state.sources.reduce(
          (max, src) => Math.max(max, src.lastFetchedAt ?? 0),
          0
        );
        state.hydrated = true;
      } finally {
        state.hydrating = false;
      }
    })();
    return hydratePromise;
  }

  if (hasPermission('settings.self')) {
    const offSettings = api.settings.onChanged(() => {
      if (signal.aborted) return;
      void api.settings
        .list()
        .then(applySettingsRecord)
        .catch(() => {});
    });
    cleanups.push(offSettings);
  }

  if (hasPermission('network.fetch')) {
    const offNetwork = api.events.on('network.changed', (event) => {
      const data = event.data as { online?: boolean } | undefined;
      if (typeof data?.online === 'boolean') {
        state.networkOnline = data.online;
        if (data.online && state.hydrated) {
          const now = Date.now();
          for (const source of state.sources) {
            if (source.lastStatus === 'error') source.nextRetryAt = now;
          }
          void refreshScheduled(() => signal.aborted);
        }
      }
    });
    cleanups.push(offNetwork);
  }

  function mergeSourceArticles(
    source: FeedSource,
    parsedItems: ReturnType<typeof parseItemsToFeedItems>
  ): number {
    const existingById = new Map(state.items.map((item) => [item.id, item]));
    const otherItems = state.items.filter((item) => item.sourceId !== source.id);
    const oldSourceItems = state.items.filter((item) => item.sourceId === source.id);

    let addedCount = 0;
    const mergedMap = new Map<string, FeedItem>();

    // 先保留旧的已收藏条目及未超过上限的旧条目，随后由新抓取结果更新元数据并保留已读/收藏标记
    for (const old of oldSourceItems) {
      mergedMap.set(old.id, {
        ...old,
        sourceName: source.name,
        sourceKind: source.kind,
        sourceColor: source.color,
      });
    }

    for (const incoming of parsedItems) {
      const prev = existingById.get(incoming.id);
      if (!mergedMap.has(incoming.id)) addedCount += 1;
      mergedMap.set(incoming.id, {
        ...incoming,
        read: prev?.read ?? false,
        starred: prev?.starred ?? false,
        tags: prev?.tags ?? incoming.tags ?? [],
        important: prev?.important ?? incoming.important ?? false,
      });
    }

    const limit = state.preferences.maxItemsPerSource;
    const allForSource = [...mergedMap.values()].sort(
      (a, b) => b.publishedAt - a.publishedAt || b.fetchedAt - a.fetchedAt
    );
    // 收藏条目优先保留
    const kept: FeedItem[] = [];
    for (const item of allForSource) {
      if (item.starred || kept.length < limit) {
        kept.push(item);
      }
    }

    state.items = [...kept, ...otherItems]
      .sort((a, b) => b.publishedAt - a.publishedAt || b.fetchedAt - a.fetchedAt)
      .slice(0, MAX_TOTAL_ITEMS);
    syncSourceCounts();
    return addedCount;
  }

  function parseItemsToFeedItems(
    source: FeedSource,
    articles: ParsedArticle[],
    now: number
  ): FeedItem[] {
    return articles.map((article, idx) => ({
      id: buildItemId(source.id, article.guid, article.url, article.title),
      sourceId: source.id,
      sourceName: source.name,
      sourceKind: source.kind,
      sourceColor: source.color,
      title: article.title,
      url: article.url,
      summary: article.summary,
      content: article.content,
      contentFormat: article.contentFormat,
      imageUrl: article.imageUrl,
      media: article.media,
      author: article.author,
      // 无发布时间时按列表顺序分配递减时间戳，保证原始网页顺序稳定
      publishedAt: article.publishedAt ?? now - idx * 1000,
      categories: article.categories,
      read: false,
      starred: false,
      fetchedAt: now,
      tags: [],
      important: false,
    }));
  }

  function applyRules(items: FeedItem[]): string[] {
    const notifications: string[] = [];
    for (const item of items) {
      for (const rule of state.rules) {
        if (!rule.enabled || (rule.sourceId && rule.sourceId !== item.sourceId)) continue;
        const haystack = `${item.title}\n${item.summary}\n${item.content}`.toLowerCase();
        const included =
          rule.includeKeywords.length === 0 ||
          rule.includeKeywords.some((keyword) => haystack.includes(keyword.toLowerCase()));
        const excluded = rule.excludeKeywords.some((keyword) =>
          haystack.includes(keyword.toLowerCase())
        );
        if (!included || excluded) continue;
        if (rule.star) item.starred = true;
        if (rule.important) item.important = true;
        if (rule.tag && !item.tags.includes(rule.tag)) item.tags.push(rule.tag);
        if (rule.notify) notifications.push(`规则「${rule.name}」命中：${item.title}`);
      }
    }
    return notifications;
  }

  async function notifyRefresh(message: string, tone: NotificationPayload['tone']) {
    if (signal.aborted || !hasPermission('system.notifications')) return;
    try {
      await api.system.showNotification({
        type: 'richText',
        size: 'md',
        title: '信息源聚合',
        message,
        tone,
      });
    } catch {
      // 宿主通知不可用时，页面仍会显示同步结果。
    }
  }

  function failedRefresh(sourceId: string, error: string): SourceFetchResult {
    return { sourceId, ok: false, fetchedCount: 0, addedCount: 0, discoveredFeeds: [], error };
  }

  async function logFetch(
    source: Pick<FeedSource, 'kind'> & Partial<Pick<FeedSource, 'id' | 'name'>>,
    trigger: RefreshTrigger,
    durationMs: number,
    result: Pick<SourceFetchResult, 'ok' | 'fetchedCount' | 'statusCode' | 'error'> &
      Partial<Pick<SourceFetchResult, 'addedCount'>>
  ) {
    if (signal.aborted || !hasPermission('observability.logs')) return;
    const meta = removeUndefined({
      sourceId: source.id,
      sourceName: source.name,
      sourceKind: source.kind,
      trigger,
      durationMs,
      ok: result.ok,
      fetchedCount: result.fetchedCount,
      addedCount: result.addedCount,
      statusCode: result.statusCode,
      error: result.error?.replace(/https?:\/\/[^\s]+/gi, '[URL]'),
    });
    try {
      if (result.ok) await api.logger.info('信息源抓取成功', meta);
      else await api.logger.error('信息源抓取失败', meta);
    } catch {
      // 日志权限或额度变化时仍返回抓取结果。
    }
  }

  async function performSourceSync(
    source: FeedSource,
    trigger: RefreshTrigger,
    isCancelled?: () => boolean
  ): Promise<SourceFetchResult> {
    const { id: sourceId, url, kind, userAgent, htmlConfig, jsonConfig } = source;
    const { nextRefreshAt, refreshIntervalMinutes } = source;
    const started = Date.now();
    let durationMs = 0;
    let result: SourceFetchResult;
    source.lastStatus = 'fetching';
    source.lastError = undefined;

    function isStale() {
      return (
        signal.aborted ||
        isCancelled?.() ||
        !state.sources.includes(source) ||
        source.url !== url ||
        source.kind !== kind ||
        source.userAgent !== userAgent ||
        source.htmlConfig !== htmlConfig ||
        source.jsonConfig !== jsonConfig ||
        (trigger === 'scheduled' && (!source.enabled || !source.refreshIntervalMinutes))
      );
    }

    function advanceSchedule(now: number) {
      if (
        source.nextRefreshAt === nextRefreshAt &&
        source.refreshIntervalMinutes === refreshIntervalMinutes
      ) {
        setNextRefresh(source, now, trigger === 'scheduled' ? nextRefreshAt : undefined);
      }
    }

    try {
      const { statusCode, finalUrl, parsed, notModified, etag, lastModified } =
        await fetchAndParseSource(api, source, state.preferences.fetchTimeoutSec);
      const now = Date.now();
      durationMs = Math.max(0, now - started);
      if (isStale()) {
        source.lastStatus = 'idle';
        return failedRefresh(sourceId, '已取消');
      }

      const parsedItems = parsed?.items ?? [];
      const freshItems = notModified ? [] : parseItemsToFeedItems(source, parsedItems, now);
      const ruleNotifications = applyRules(freshItems);
      const addedCount = notModified ? 0 : mergeSourceArticles(source, freshItems);
      if (!notModified && parsed) {
        if (!source.siteUrl && parsed.siteUrl) source.siteUrl = parsed.siteUrl;
        if (!source.description && parsed.feedDescription)
          source.description = parsed.feedDescription;
        source.discoveredFeeds = parsed.discoveredFeeds.length ? parsed.discoveredFeeds : undefined;
      }

      source.lastFetchedAt = now;
      source.lastSuccessAt = now;
      source.lastStatusCode = statusCode;
      source.lastDurationMs = durationMs;
      source.lastFetchedCount = parsedItems.length;
      source.lastAddedCount = addedCount;
      source.consecutiveFailures = 0;
      source.retryCount = 0;
      source.nextRetryAt = undefined;
      if (etag) source.etag = etag;
      if (lastModified) source.lastModified = lastModified;
      source.lastStatus = 'ok';
      source.lastError = undefined;
      advanceSchedule(now);
      state.lastGlobalRefreshAt = Math.max(state.lastGlobalRefreshAt, now);

      await Promise.all([persistSources(), persistItems()]);
      if (ruleNotifications.length > 0) {
        await notifyRefresh(ruleNotifications.slice(0, 3).join('\n'), 'info');
      }

      result = {
        sourceId,
        ok: true,
        statusCode,
        finalUrl,
        fetchedCount: parsedItems.length,
        addedCount,
        discoveredFeeds: parsed?.discoveredFeeds ?? [],
        notModified,
      };
    } catch (error) {
      if (isStale()) {
        source.lastStatus = 'idle';
        return failedRefresh(sourceId, '已取消');
      }
      const now = Date.now();
      durationMs = Math.max(0, now - started);
      const errText = formatFetchError(error);
      source.lastStatus = 'error';
      source.lastError = errText;
      source.lastFetchedAt = now;
      source.lastFailureAt = now;
      source.lastDurationMs = durationMs;
      source.consecutiveFailures = (source.consecutiveFailures ?? 0) + 1;
      if (trigger !== 'batch') {
        source.retryCount = (source.retryCount ?? 0) + 1;
        source.nextRetryAt = now + RETRY_BASE_MS * 2 ** Math.min((source.retryCount ?? 1) - 1, 4);
      }
      advanceSchedule(now);
      await persistSources();
      result = failedRefresh(sourceId, errText);
    }
    await logFetch(source, trigger, durationMs, result);
    return result;
  }

  async function syncWithRetry(
    source: FeedSource,
    trigger: RefreshTrigger,
    isCancelled?: () => boolean
  ): Promise<SourceFetchResult> {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const result = await performSourceSync(source, trigger, isCancelled);
      const retryable =
        !result.ok &&
        trigger !== 'test' &&
        trigger !== 'batch' &&
        attempt < MAX_RETRIES &&
        !/PERMISSION_DENIED|URL_INVALID|HTTP 4\d\d/.test(result.error ?? '');
      if (!retryable || signal.aborted || isCancelled?.()) return result;
      await new Promise<void>((resolve) => setTimeout(resolve, RETRY_BASE_MS * 2 ** attempt));
    }
    return failedRefresh(source.id, '达到最大重试次数');
  }

  function syncSource(source: FeedSource, trigger: RefreshTrigger, isCancelled?: () => boolean) {
    const pending = sourceRefreshes.get(source.id);
    if (pending) return pending;
    const task = syncWithRetry(source, trigger, isCancelled).finally(() => {
      sourceRefreshes.delete(source.id);
    });
    sourceRefreshes.set(source.id, task);
    return task;
  }

  async function refreshSource(sourceId: string): Promise<SourceFetchResult> {
    await hydrate();
    const source = state.sources.find((entry) => entry.id === sourceId);
    if (!source) return failedRefresh(sourceId, '未找到指定信息源');
    const result = await syncSource(source, 'manual');
    if (!signal.aborted && result.error !== '已取消') {
      const message = result.ok
        ? `「${source.name}」同步完成，新增 ${result.addedCount} 条内容。`
        : `「${source.name}」同步失败：${result.error}`;
      state.statusBanner = '';
      void notifyRefresh(message, result.ok ? 'success' : 'error');
    }
    return result;
  }

  function isRefreshDue(source: FeedSource, now: number) {
    return (
      source.enabled &&
      ((source.refreshIntervalMinutes !== undefined && (source.nextRefreshAt ?? 0) <= now) ||
        (source.nextRetryAt !== undefined && source.nextRetryAt <= now)) &&
      !sourceRefreshes.has(source.id)
    );
  }

  async function syncTargets(
    targets: FeedSource[],
    trigger: 'batch' | 'scheduled',
    isCancelled?: () => boolean,
    onProgress?: (progress: number, message: string) => void
  ) {
    // Leave time for the last in-flight requests and notification before the host's 5-minute deadline.
    const stopStartingAt = trigger === 'scheduled' ? Date.now() + 3 * 60_000 : Infinity;
    let completed = 0;
    let succeeded = 0;
    let failed = 0;
    let added = 0;
    let cursor = 0;

    async function workerLoop() {
      while (
        cursor < targets.length &&
        !signal.aborted &&
        !isCancelled?.() &&
        Date.now() < stopStartingAt
      ) {
        const target = targets[cursor++];
        if (!state.sources.includes(target) || !target.enabled) continue;
        if (trigger === 'scheduled' && !isRefreshDue(target, Date.now())) continue;
        const result = await syncSource(target, trigger, isCancelled);
        if (result.error === '已取消') continue;
        completed += 1;
        if (result.ok) {
          succeeded += 1;
          added += result.addedCount;
        } else {
          failed += 1;
        }
        onProgress?.(
          Math.round((completed / targets.length) * 100),
          `已完成 ${completed}/${targets.length}：${target.name}`
        );
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(REFRESH_CONCURRENCY, targets.length) }, workerLoop)
    );
    return { completed, succeeded, failed, added };
  }

  async function refreshScheduled(isCancelled: () => boolean): Promise<void> {
    if (!hasPermission('background.run') || !hasPermission('network.fetch')) return;
    await hydrate();
    const now = Date.now();
    const due = state.sources
      .filter((source) => isRefreshDue(source, now))
      .sort((a, b) => (a.nextRefreshAt ?? 0) - (b.nextRefreshAt ?? 0));
    const { succeeded, added } = await syncTargets(due, 'scheduled', isCancelled);
    if (succeeded > 0 && !isCancelled()) {
      await notifyRefresh(
        `定时更新完成：${succeeded} 个信息源成功，新增 ${added} 条内容。`,
        'success'
      );
    }
  }

  async function refreshAll(options?: {
    isCancelled?: () => boolean;
    onProgress?: (progress: number, message: string) => void;
  }): Promise<{ total: number; succeeded: number; failed: number; added: number }> {
    await hydrate();
    if (state.refreshingAll) {
      return { total: 0, succeeded: 0, failed: 0, added: 0 };
    }
    const targets = state.sources.filter((s) => s.enabled);
    if (!targets.length) {
      void notifyRefresh('暂无已启用的信息源，请前往设置页添加或启用。', 'warning');
      return { total: 0, succeeded: 0, failed: 0, added: 0 };
    }

    state.refreshingAll = true;
    state.statusBanner = '';

    try {
      const { completed, succeeded, failed, added } = await syncTargets(
        targets,
        'batch',
        options?.isCancelled,
        options?.onProgress
      );
      state.lastGlobalRefreshAt = Date.now();
      const message =
        failed === 0
          ? `全部同步完成：${succeeded} 个信息源正常，新增 ${added} 条内容`
          : `同步完成：${succeeded} 个成功，${failed} 个失败，新增 ${added} 条内容`;
      const tone = failed === 0 ? 'success' : succeeded === 0 ? 'error' : 'warning';
      if (completed === targets.length && !options?.isCancelled?.()) {
        void notifyRefresh(message, tone);
      }
      return { total: targets.length, succeeded, failed, added };
    } finally {
      state.refreshingAll = false;
    }
  }

  async function saveSource(input: SourceInput): Promise<FeedSource> {
    await hydrate();
    const url = validateSourceUrl(input.url);
    const name = input.name.trim();
    if (!name) throw new Error('请输入信息源名称');
    const interval = normalizeRefreshInterval(input.refreshIntervalMinutes);
    if (input.refreshIntervalMinutes !== undefined && interval === undefined) {
      throw new Error(`请输入 1 至 ${MAX_REFRESH_INTERVAL_MINUTES} 的整数分钟数`);
    }

    const existing = input.id ? state.sources.find((s) => s.id === input.id) : undefined;
    if (existing) {
      const scheduleChanged =
        existing.refreshIntervalMinutes !== interval || existing.enabled !== input.enabled;
      existing.name = name;
      existing.kind = input.kind;
      existing.url = url;
      existing.siteUrl = input.siteUrl?.trim() || undefined;
      existing.category = input.category.trim() || '默认分组';
      existing.folder = input.folder?.trim() || undefined;
      existing.color = input.color || existing.color;
      existing.enabled = input.enabled;
      existing.refreshIntervalMinutes = interval;
      if (scheduleChanged) setNextRefresh(existing);
      existing.description = input.description?.trim() || undefined;
      existing.userAgent = input.userAgent?.trim() || undefined;
      existing.request = input.request;
      existing.htmlConfig =
        input.kind === 'web-html' ? { mode: 'auto', ...input.htmlConfig } : undefined;
      existing.jsonConfig =
        input.kind === 'web-json' ? { titlePath: 'title', ...input.jsonConfig } : undefined;

      // 同步更新已有文章中的来源显示名称与色标
      for (const item of state.items) {
        if (item.sourceId === existing.id) {
          item.sourceName = existing.name;
          item.sourceKind = existing.kind;
          item.sourceColor = existing.color;
        }
      }
      state.statusBanner = `已更新信息源「${existing.name}」`;
      await Promise.all([persistSources(), persistItems()]);
      return existing;
    }

    const id = `src-${stableHash(`${url}|${Date.now()}|${state.sources.length}`)}`;
    const created: FeedSource = {
      id,
      name,
      kind: input.kind,
      url,
      siteUrl: input.siteUrl?.trim() || undefined,
      category: input.category.trim() || '默认分组',
      folder: input.folder?.trim() || undefined,
      color: input.color || SOURCE_COLORS[state.sources.length % SOURCE_COLORS.length],
      enabled: input.enabled,
      refreshIntervalMinutes: interval,
      description: input.description?.trim() || undefined,
      userAgent: input.userAgent?.trim() || undefined,
      request: input.request,
      htmlConfig: input.kind === 'web-html' ? { mode: 'auto', ...input.htmlConfig } : undefined,
      jsonConfig:
        input.kind === 'web-json' ? { titlePath: 'title', ...input.jsonConfig } : undefined,
      lastStatus: 'idle',
      itemCount: 0,
      consecutiveFailures: 0,
      retryCount: 0,
    };
    setNextRefresh(created);
    state.sources.push(created);
    state.statusBanner = `已添加信息源「${created.name}」`;
    await persistSources();
    return created;
  }

  async function toggleSourceEnabled(sourceId: string): Promise<void> {
    await hydrate();
    const src = state.sources.find((s) => s.id === sourceId);
    if (!src) return;
    src.enabled = !src.enabled;
    setNextRefresh(src);
    state.statusBanner = `已${src.enabled ? '启用' : '停用'}「${src.name}」`;
    await persistSources();
  }

  async function deleteSource(sourceId: string): Promise<void> {
    await hydrate();
    const index = state.sources.findIndex((s) => s.id === sourceId);
    if (index < 0) return;
    const [removed] = state.sources.splice(index, 1);
    state.items = state.items.filter((item) => item.sourceId !== sourceId);
    state.statusBanner = `已删除信息源「${removed.name}」及其缓存条目`;
    await Promise.all([persistSources(), persistItems()]);
  }

  async function addDiscoveredFeed(
    feed: DiscoveredFeed,
    category = '自动发现'
  ): Promise<FeedSource> {
    await hydrate();
    const existing = state.sources.find((s) => s.url === feed.url);
    if (existing) {
      state.statusBanner = `订阅源「${existing.name}」已存在`;
      return existing;
    }
    return saveSource({
      name: feed.title || new URL(feed.url).hostname,
      kind: 'rss',
      url: feed.url,
      category,
      color: SOURCE_COLORS[state.sources.length % SOURCE_COLORS.length],
      enabled: true,
      description: '从网页抓取结果中自动发现的官方订阅源。',
    });
  }

  async function markItemRead(itemId: string, read = true): Promise<void> {
    const item = state.items.find((entry) => entry.id === itemId);
    if (!item || item.read === read) return;
    item.read = read;
    await persistItems();
  }

  async function toggleItemStar(itemId: string): Promise<void> {
    const item = state.items.find((entry) => entry.id === itemId);
    if (!item) return;
    item.starred = !item.starred;
    await persistItems();
  }

  async function setItemImportant(itemId: string, important = true): Promise<void> {
    const item = state.items.find((entry) => entry.id === itemId);
    if (!item || item.important === important) return;
    item.important = important;
    await persistItems();
  }

  async function setItemTags(itemId: string, tags: string[]): Promise<void> {
    const item = state.items.find((entry) => entry.id === itemId);
    if (!item) return;
    item.tags = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))].slice(0, 12);
    await persistItems();
  }

  async function saveRule(rule: FeedRule): Promise<void> {
    const normalized = {
      ...rule,
      name: rule.name.trim(),
      includeKeywords: rule.includeKeywords.map((value) => value.trim()).filter(Boolean),
      excludeKeywords: rule.excludeKeywords.map((value) => value.trim()).filter(Boolean),
      tag: rule.tag?.trim() || undefined,
    };
    const index = state.rules.findIndex((entry) => entry.id === rule.id);
    if (index >= 0) state.rules.splice(index, 1, normalized);
    else state.rules.push(normalized);
    await persistRulesAndViews();
  }

  async function deleteRule(ruleId: string): Promise<void> {
    state.rules = state.rules.filter((rule) => rule.id !== ruleId);
    await persistRulesAndViews();
  }

  async function saveView(view: SavedFeedView): Promise<void> {
    const index = state.savedViews.findIndex((entry) => entry.id === view.id);
    if (index >= 0) state.savedViews.splice(index, 1, view);
    else state.savedViews.push(view);
    await persistRulesAndViews();
  }

  async function deleteView(viewId: string): Promise<void> {
    state.savedViews = state.savedViews.filter((view) => view.id !== viewId);
    await persistRulesAndViews();
  }

  async function markAllRead(sourceId?: string): Promise<number> {
    let changed = 0;
    for (const item of state.items) {
      if (sourceId && item.sourceId !== sourceId) continue;
      if (!item.read) {
        item.read = true;
        changed += 1;
      }
    }
    if (changed > 0) {
      state.statusBanner = sourceId
        ? `已将该信息源的 ${changed} 条未读内容标记为已读`
        : `已将全部 ${changed} 条未读内容标记为已读`;
      await persistItems();
    }
    return changed;
  }

  async function updatePreferences(next: Partial<AggregatorPreferences>): Promise<void> {
    const merged: AggregatorPreferences = {
      fetchTimeoutSec: clampNumber(
        next.fetchTimeoutSec ?? state.preferences.fetchTimeoutSec,
        DEFAULT_PREFERENCES.fetchTimeoutSec,
        3,
        60
      ),
      maxItemsPerSource: clampNumber(
        next.maxItemsPerSource ?? state.preferences.maxItemsPerSource,
        DEFAULT_PREFERENCES.maxItemsPerSource,
        10,
        200
      ),
      pageSize: clampNumber(
        next.pageSize ?? state.preferences.pageSize,
        DEFAULT_PREFERENCES.pageSize,
        6,
        24
      ),
      defaultSort: normalizeSortMode(next.defaultSort ?? state.preferences.defaultSort),
      showExcerpt:
        next.showExcerpt === undefined ? state.preferences.showExcerpt : Boolean(next.showExcerpt),
      markReadOnOpen:
        next.markReadOnOpen === undefined
          ? state.preferences.markReadOnOpen
          : Boolean(next.markReadOnOpen),
    };
    state.preferences = merged;

    if (hasPermission('settings.self')) {
      try {
        await Promise.all([
          api.settings.set('fetchTimeoutSec', merged.fetchTimeoutSec),
          api.settings.set('maxItemsPerSource', merged.maxItemsPerSource),
          api.settings.set('pageSize', merged.pageSize),
          api.settings.set('defaultSort', merged.defaultSort),
          api.settings.set('showExcerpt', merged.showExcerpt),
          api.settings.set('markReadOnOpen', merged.markReadOnOpen),
        ]);
        state.statusBanner = '偏好设置已保存并与宿主设置同步';
      } catch (error) {
        state.errorBanner = `保存宿主设置失败：${error instanceof Error ? error.message : String(error)}`;
      }
    } else {
      state.statusBanner = '偏好设置已生效（未授权 settings.self，仅保留在本次会话）';
    }
  }

  async function resetPreferences(): Promise<void> {
    state.preferences = { ...DEFAULT_PREFERENCES };
    if (hasPermission('settings.self')) {
      try {
        await Promise.all([
          api.settings.reset('fetchTimeoutSec'),
          api.settings.reset('maxItemsPerSource'),
          api.settings.reset('pageSize'),
          api.settings.reset('defaultSort'),
          api.settings.reset('showExcerpt'),
          api.settings.reset('markReadOnOpen'),
        ]);
      } catch {
        // 忽略重置错误，至少已在内存中恢复
      }
    }
    state.statusBanner = '已恢复默认偏好设置';
  }

  async function testSource(
    draft: Pick<
      SourceInput,
      'id' | 'name' | 'kind' | 'url' | 'userAgent' | 'request' | 'htmlConfig' | 'jsonConfig'
    >
  ): Promise<TestScrapeResult> {
    const started = Date.now();
    const result = await testScrapeSource(api, draft, state.preferences.fetchTimeoutSec);
    await logFetch(draft, 'test', Math.max(0, Date.now() - started), {
      ...result,
      fetchedCount: result.totalCount,
    });
    return result;
  }

  async function openExternalUrl(url: string): Promise<{ ok: boolean; message?: string }> {
    if (!url) return { ok: false, message: '当前条目没有原文链接' };
    if (!hasPermission('navigation.open')) {
      return { ok: false, message: '未批准 navigation.open 权限，请手动复制链接访问' };
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') {
        return {
          ok: false,
          message: '宿主安全策略仅支持通过系统浏览器打开 HTTPS 链接，请复制下方地址手动打开',
        };
      }
      await api.system.openExternal(url);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: `无法打开外部链接：${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  function exportConfigJson(): string {
    return serializeFeedBackup({
      preferences: state.preferences,
      layout: state.layout,
      rules: state.rules.map((rule) => ({ ...rule })),
      savedViews: state.savedViews.map((view) => ({ ...view, tags: [...view.tags] })),
      sources: state.sources.map((s) => ({ ...s })),
      items: state.items.map((item) => ({ ...item, categories: [...item.categories] })),
    });
  }

  async function importConfigJson(
    rawText: string,
    mode: 'merge' | 'replace' = 'merge'
  ): Promise<{ added: number; updated: number }> {
    await hydrate();
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error('JSON 格式错误，请检查导入内容');
    }
    const backup = migrateFeedBackup(parsed);
    if (mode === 'replace') {
      state.sources = [];
      state.items = [];
      state.rules = [];
      state.savedViews = [];
    }
    const rawSources = backup.sources;
    let added = 0;
    let updated = 0;
    for (let i = 0; i < rawSources.length; i += 1) {
      const sanitized = sanitizeSource(rawSources[i], state.sources.length + i);
      if (!sanitized) continue;
      const existing = state.sources.find((s) => s.url === sanitized.url);
      if (existing) {
        existing.name = sanitized.name;
        existing.kind = sanitized.kind;
        existing.category = sanitized.category;
        existing.folder = sanitized.folder;
        existing.color = sanitized.color;
        existing.enabled = sanitized.enabled;
        existing.refreshIntervalMinutes = sanitized.refreshIntervalMinutes;
        setNextRefresh(existing);
        existing.description = sanitized.description;
        existing.userAgent = sanitized.userAgent;
        existing.request = sanitized.request;
        existing.htmlConfig = sanitized.htmlConfig;
        existing.jsonConfig = sanitized.jsonConfig;
        updated += 1;
      } else {
        setNextRefresh(sanitized);
        state.sources.push(sanitized);
        added += 1;
      }
    }
    if (backup.preferences) await updatePreferences(backup.preferences);
    if (backup.layout) {
      if (typeof backup.layout.sidebarCollapsed === 'boolean')
        state.layout.sidebarCollapsed = backup.layout.sidebarCollapsed;
      if (typeof backup.layout.listCollapsed === 'boolean')
        state.layout.listCollapsed = backup.layout.listCollapsed;
      await api.storage.set(STORAGE_KEY_LAYOUT, { ...state.layout });
    }
    if (backup.items?.length) {
      const existing = new Map(state.items.map((item) => [item.id, item]));
      for (const item of backup.items) {
        if (!item || typeof item.id !== 'string') continue;
        const current = existing.get(item.id);
        const sanitizedItem = sanitizeItem(item);
        if (!sanitizedItem) continue;
        existing.set(item.id, current ? { ...current, ...sanitizedItem } : sanitizedItem);
      }
      state.items = [...existing.values()].slice(0, MAX_TOTAL_ITEMS);
      syncSourceCounts();
      await persistItems();
    }
    if (backup.rules) state.rules = backup.rules;
    if (backup.savedViews) state.savedViews = backup.savedViews;
    if (mode === 'replace' || backup.rules || backup.savedViews) await persistRulesAndViews();
    await persistSources();
    state.statusBanner = `JSON 导入完成：新增 ${added} 个源，更新 ${updated} 个源`;
    return { added, updated };
  }

  function exportOpml(): string {
    return exportSourcesToOpml(state.sources);
  }

  async function importOpml(rawOpml: string): Promise<number> {
    await hydrate();
    const imported = importSourcesFromOpml(rawOpml);
    if (!imported.length) {
      throw new Error('未在 OPML 内容中解析到有效的 RSS 订阅源（需包含 xmlUrl 属性）');
    }
    let added = 0;
    for (const src of imported) {
      if (state.sources.some((existing) => existing.url === src.url)) continue;
      state.sources.push(src);
      added += 1;
    }
    await persistSources();
    state.statusBanner = `OPML 导入完成：新增 ${added} 个 RSS 订阅源`;
    return added;
  }

  async function clearCachedItems(): Promise<void> {
    state.items = [];
    for (const source of state.sources) {
      source.itemCount = 0;
      source.lastStatus = 'idle';
      source.lastError = undefined;
    }
    state.statusBanner = '已清空所有缓存文章（信息源配置已保留）';
    await Promise.all([persistSources(), persistItems()]);
  }

  async function getWidgetSummary(): Promise<PluginWidgetView> {
    await hydrate();
    const sourceCount = enabledSourceIds.value.size;
    const latest = latestWidgetItems.value.slice(0, 4);
    const rows = latest.length
      ? latest.map((item) => ({
          label: `${item.read ? '' : '● '}${item.title}`,
          value: `${item.sourceName} · ${formatRelativeTime(item.publishedAt)}`,
        }))
      : [
          {
            label: '暂无缓存条目',
            value: `已启用 ${sourceCount} 个源`,
          },
        ];
    return {
      value: totalUnreadCount.value,
      message: `${sourceCount} 个信息源 · ${totalUnreadCount.value} 条未读`,
      rows,
    };
  }

  function dispose() {
    while (cleanups.length) {
      const fn = cleanups.pop();
      try {
        fn?.();
      } catch {
        // 忽略清理异常
      }
    }
  }

  return {
    api,
    state,
    unreadCountBySource,
    totalCountBySource,
    totalUnreadCount,
    enabledSourceIds,
    latestWidgetItems,
    starredCount,
    hasPermission,
    hydrate,
    setPanelCollapsed,
    refreshSource,
    refreshAll,
    refreshScheduled,
    saveSource,
    toggleSourceEnabled,
    deleteSource,
    addDiscoveredFeed,
    markItemRead,
    toggleItemStar,
    setItemImportant,
    setItemTags,
    saveRule,
    deleteRule,
    saveView,
    deleteView,
    markAllRead,
    updatePreferences,
    resetPreferences,
    testSource,
    openExternalUrl,
    exportConfigJson,
    importConfigJson,
    exportOpml,
    importOpml,
    clearCachedItems,
    getWidgetSummary,
    dispose,
  };
}

export type AggregatorStore = ReturnType<typeof createAggregatorStore>;
