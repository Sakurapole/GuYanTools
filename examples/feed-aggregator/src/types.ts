export type SourceKind = 'rss' | 'web-html' | 'web-json';
export type HtmlExtractMode = 'selector' | 'auto';
export type SourceSyncStatus = 'idle' | 'fetching' | 'ok' | 'error';
export type SortMode = 'newest' | 'unread-first' | 'source';
export type FilterMode = 'all' | 'unread' | 'starred' | 'important';

export interface HtmlScrapeConfig {
  mode: HtmlExtractMode;
  listSelector?: string;
  titleSelector?: string;
  linkSelector?: string;
  linkAttr?: string;
  summarySelector?: string;
  timeSelector?: string;
  authorSelector?: string;
  includePattern?: string;
  excludePattern?: string;
}

export interface JsonScrapeConfig {
  itemsPath?: string;
  titlePath: string;
  linkPath?: string;
  linkTemplate?: string;
  summaryPath?: string;
  timePath?: string;
  authorPath?: string;
  imagePath?: string;
  mediaPath?: string;
}

export interface SourceRequestConfig {
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
  pagination?: {
    nextUrlPath?: string;
    nextSelector?: string;
    maxPages?: number;
  };
}

export interface DiscoveredFeed {
  url: string;
  title: string;
  type: string;
}

export interface FeedMedia {
  url: string;
  type?: string;
  length?: number;
  title?: string;
}

export interface FeedSource {
  id: string;
  name: string;
  kind: SourceKind;
  url: string;
  siteUrl?: string;
  category: string;
  folder?: string;
  color: string;
  enabled: boolean;
  refreshIntervalMinutes?: number;
  nextRefreshAt?: number;
  description?: string;
  userAgent?: string;
  request?: SourceRequestConfig;
  htmlConfig?: HtmlScrapeConfig;
  jsonConfig?: JsonScrapeConfig;
  lastFetchedAt?: number;
  lastSuccessAt?: number;
  lastFailureAt?: number;
  lastStatusCode?: number;
  lastDurationMs?: number;
  lastFetchedCount?: number;
  lastAddedCount?: number;
  consecutiveFailures?: number;
  retryCount?: number;
  nextRetryAt?: number;
  etag?: string;
  lastModified?: string;
  lastStatus: SourceSyncStatus;
  lastError?: string;
  itemCount: number;
  discoveredFeeds?: DiscoveredFeed[];
}

export interface FeedItem {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceKind: SourceKind;
  sourceColor: string;
  title: string;
  url: string;
  summary: string;
  content: string;
  contentFormat?: 'text';
  imageUrl?: string;
  media?: FeedMedia[];
  author?: string;
  publishedAt: number;
  categories: string[];
  tags: string[];
  important: boolean;
  read: boolean;
  starred: boolean;
  fetchedAt: number;
}

export interface AggregatorPreferences {
  fetchTimeoutSec: number;
  maxItemsPerSource: number;
  pageSize: number;
  defaultSort: SortMode;
  showExcerpt: boolean;
  markReadOnOpen: boolean;
}

export interface FeedRule {
  id: string;
  name: string;
  enabled: boolean;
  sourceId?: string;
  includeKeywords: string[];
  excludeKeywords: string[];
  notify: boolean;
  star: boolean;
  important: boolean;
  tag?: string;
}

export interface SavedFeedView {
  id: string;
  name: string;
  query: string;
  sourceId?: string;
  filter: FilterMode;
  sort: SortMode;
  tags: string[];
}

export interface ParsedArticle {
  guid?: string;
  title: string;
  url: string;
  summary: string;
  content: string;
  contentFormat?: 'text';
  imageUrl?: string;
  media?: FeedMedia[];
  author?: string;
  publishedAt?: number;
  categories: string[];
}

export interface ParseResult {
  feedTitle?: string;
  feedDescription?: string;
  siteUrl?: string;
  items: ParsedArticle[];
  discoveredFeeds: DiscoveredFeed[];
}

export interface SourceFetchResult {
  sourceId: string;
  ok: boolean;
  statusCode?: number;
  finalUrl?: string;
  fetchedCount: number;
  addedCount: number;
  discoveredFeeds: DiscoveredFeed[];
  notModified?: boolean;
  retryAttempt?: number;
  error?: string;
}

export interface TestScrapeResult {
  ok: boolean;
  statusCode?: number;
  finalUrl?: string;
  feedTitle?: string;
  totalCount: number;
  preview: Array<{
    title: string;
    url: string;
    summary: string;
    author?: string;
    publishedAt?: number;
  }>;
  discoveredFeeds: DiscoveredFeed[];
  error?: string;
}

export type ActivePageView =
  | { kind: 'home' }
  | { kind: 'source'; sourceId: string }
  | { kind: 'settings'; tab?: 'sources' | 'preferences' | 'rules' | 'data'; editSourceId?: string };

export const SOURCE_COLORS = [
  '#0f766e',
  '#2563eb',
  '#b45309',
  '#7c3aed',
  '#be123c',
  '#15803d',
  '#0369a1',
  '#475569',
] as const;

export const MAX_REFRESH_INTERVAL_MINUTES = 1440;

export const DEFAULT_PREFERENCES: AggregatorPreferences = {
  fetchTimeoutSec: 15,
  maxItemsPerSource: 40,
  pageSize: 12,
  defaultSort: 'newest',
  showExcerpt: true,
  markReadOnOpen: true,
};
