import type { FeedMedia, JsonScrapeConfig, ParsedArticle, ParseResult } from '../types';
import {
  htmlToPlainText,
  makeSummary,
  normalizeWhitespace,
  parseDateTimestamp,
  readArticleBody,
  resolveHttpUrl,
} from './text';

export function readPath(source: unknown, pathExpr: string | undefined): unknown {
  const trimmed = pathExpr?.trim();
  if (!trimmed) return source;
  const segments = trimmed
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  let cursor: unknown = source;
  for (const segment of segments) {
    if (cursor === null || cursor === undefined) return undefined;
    if (Array.isArray(cursor)) {
      const idx = Number(segment);
      cursor = Number.isInteger(idx) ? cursor[idx] : undefined;
    } else if (typeof cursor === 'object') {
      cursor = (cursor as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }
  return cursor;
}

function renderTemplate(template: string, row: unknown): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, expr: string) => {
    const val = readPath(row, expr);
    return val === undefined || val === null ? '' : String(val);
  });
}

export function scrapeJsonDocument(
  rawBody: string,
  baseUrl: string,
  config?: JsonScrapeConfig
): ParseResult {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new Error('返回的响应不是合法 JSON 数据');
  }

  const list = readPath(payload, config?.itemsPath);
  if (!Array.isArray(list)) {
    throw new Error(
      `JSON 路径 "${config?.itemsPath || '(根数组)'}" 未指向数组，请检查 itemsPath 配置`
    );
  }

  const titlePath = config?.titlePath?.trim() || 'title';
  const items: ParsedArticle[] = [];
  const seen = new Set<string>();

  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const rawTitle = readPath(row, titlePath);
    const title = normalizeWhitespace(htmlToPlainText(String(rawTitle ?? ''), 300));
    if (!title) continue;

    let rawLink = config?.linkPath ? String(readPath(row, config.linkPath) ?? '') : '';
    if (!rawLink && config?.linkTemplate) {
      rawLink = renderTemplate(config.linkTemplate, row);
    }
    const url = resolveHttpUrl(rawLink, baseUrl) || baseUrl;
    const dedup = `${url}|${title}`.toLowerCase();
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    const rawSummary = config?.summaryPath ? readPath(row, config.summaryPath) : undefined;
    const body = readArticleBody(String(rawSummary ?? ''));
    const summary = makeSummary(body.content);
    const authorRaw = config?.authorPath ? readPath(row, config.authorPath) : undefined;
    const author = authorRaw ? normalizeWhitespace(String(authorRaw)) : undefined;
    const publishedAt = config?.timePath
      ? parseDateTimestamp(readPath(row, config.timePath))
      : undefined;
    const media: FeedMedia[] = [];
    const imageRaw = config?.imagePath ? readPath(row, config.imagePath) : undefined;
    const imageUrl = imageRaw ? resolveHttpUrl(String(imageRaw), baseUrl) : '';
    if (imageUrl) media.push({ url: imageUrl, type: 'image/*' });
    const mediaRaw = config?.mediaPath ? readPath(row, config.mediaPath) : undefined;
    if (Array.isArray(mediaRaw)) {
      for (const entry of mediaRaw) {
        if (typeof entry === 'string') {
          const url = resolveHttpUrl(entry, baseUrl);
          if (url) media.push({ url });
          continue;
        }
        if (!entry || typeof entry !== 'object') continue;
        const record = entry as Record<string, unknown>;
        const url = resolveHttpUrl(String(record.url ?? record.href ?? ''), baseUrl);
        if (!url) continue;
        const size = Number(record.length ?? record.size ?? record.size_in_bytes);
        media.push({
          url,
          type: typeof record.type === 'string' ? record.type : undefined,
          length: Number.isFinite(size) && size > 0 ? size : undefined,
          title: typeof record.title === 'string' ? record.title : undefined,
        });
      }
    }

    items.push({
      guid: String(readPath(row, 'id') ?? readPath(row, 'objectID') ?? '') || undefined,
      title,
      url,
      summary,
      ...body,
      content: body.content || summary || title,
      imageUrl: media.find((entry) => entry.type?.startsWith('image/'))?.url,
      media,
      author: author || undefined,
      publishedAt,
      categories: [],
    });
  }

  return {
    siteUrl: baseUrl,
    items,
    discoveredFeeds: [],
  };
}
