import type { AggregatorPreferences, FeedItem, FeedRule, FeedSource, SavedFeedView } from './types';

export const FEED_BACKUP_VERSION = 2 as const;

export interface FeedBackupV2 {
  version: 2;
  exportedAt: string;
  preferences?: Partial<AggregatorPreferences>;
  layout?: { sidebarCollapsed?: boolean; listCollapsed?: boolean };
  rules?: FeedRule[];
  savedViews?: SavedFeedView[];
  sources: FeedSource[];
  items?: FeedItem[];
}

export interface FeedBackupPreview {
  version: 1 | 2;
  sourceCount: number;
  itemCount: number;
  hasPreferences: boolean;
  hasLayout: boolean;
  ruleCount: number;
  viewCount: number;
  sourceUrls: string[];
}

export function migrateFeedBackup(raw: unknown): FeedBackupV2 {
  if (Array.isArray(raw)) {
    return {
      version: 2,
      exportedAt: new Date().toISOString(),
      sources: raw.filter((entry): entry is FeedSource =>
        Boolean(entry && typeof entry === 'object')
      ),
    };
  }
  if (!raw || typeof raw !== 'object') throw new Error('备份格式错误，必须是对象或 sources 数组');
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.sources)) throw new Error('未在备份中找到 sources 数组');
  const version = record.version === 2 ? 2 : 1;
  return {
    version: 2,
    exportedAt:
      typeof record.exportedAt === 'string' ? record.exportedAt : new Date().toISOString(),
    preferences:
      record.preferences && typeof record.preferences === 'object'
        ? (record.preferences as Partial<AggregatorPreferences>)
        : undefined,
    layout:
      record.layout && typeof record.layout === 'object'
        ? (record.layout as FeedBackupV2['layout'])
        : undefined,
    rules: Array.isArray(record.rules) ? (record.rules as FeedRule[]) : undefined,
    savedViews: Array.isArray(record.savedViews)
      ? (record.savedViews as SavedFeedView[])
      : undefined,
    sources: record.sources as FeedSource[],
    items: Array.isArray(record.items) ? (record.items as FeedItem[]) : undefined,
  };
}

export function previewFeedBackup(rawText: string): FeedBackupPreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('JSON 格式错误，请检查导入内容');
  }
  const version =
    parsed && typeof parsed === 'object' && (parsed as Record<string, unknown>).version === 2
      ? 2
      : 1;
  const backup = migrateFeedBackup(parsed);
  return {
    version,
    sourceCount: backup.sources.length,
    itemCount: backup.items?.length ?? 0,
    hasPreferences: Boolean(backup.preferences),
    hasLayout: Boolean(backup.layout),
    ruleCount: backup.rules?.length ?? 0,
    viewCount: backup.savedViews?.length ?? 0,
    sourceUrls: backup.sources.map((source) => source.url).filter(Boolean),
  };
}

export function serializeFeedBackup(input: Omit<FeedBackupV2, 'version' | 'exportedAt'>): string {
  return JSON.stringify(
    {
      version: FEED_BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      ...input,
    },
    null,
    2
  );
}
