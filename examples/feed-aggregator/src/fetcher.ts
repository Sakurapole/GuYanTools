import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';
import type { FeedSource, ParseResult, TestScrapeResult } from './types';
import { discoverFeeds, parseHtml, queryOne, scrapeHtmlDocument } from './parsers/html';
import { readPath, scrapeJsonDocument } from './parsers/json_scraper';
import { parseFeedDocument } from './parsers/xml';
import { resolveHttpUrl } from './parsers/text';

const ACCEPT_HEADERS: Record<FeedSource['kind'], string> = {
  rss: 'application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml;q=0.9, */*;q=0.8',
  'web-html': 'text/html, application/xhtml+xml;q=0.9, */*;q=0.8',
  'web-json': 'application/json, text/plain;q=0.9, */*;q=0.8',
};
const SAFE_REQUEST_HEADERS = new Set(['accept', 'accept-language', 'referer', 'user-agent']);

export function formatFetchError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/PERMISSION_DENIED/i.test(message)) {
    return '缺少网络访问权限（network.fetch），请在插件权限页批准后重试。';
  }
  if (/NETWORK_PRIVATE_DENIED/i.test(message)) {
    return '宿主安全策略仅允许访问公网 HTTP(S) 地址，已阻止内网或回环地址。';
  }
  if (/NETWORK_RESPONSE_TOO_LARGE/i.test(message)) {
    return '目标页面体积超过安全上限，无法完整抓取。';
  }
  if (/QUOTA_EXCEEDED/i.test(message)) {
    return '网络并发或配额受限，请稍后重试。';
  }
  if (/AbortError|aborted|timeout/i.test(message)) {
    return '请求超时，请在设置中适当调大超时时间或检查目标站点连通性。';
  }
  return message;
}

export function validateSourceUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('请输入目标地址 URL');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL 格式无效，请输入完整的 http:// 或 https:// 地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议');
  }
  return parsed.toString();
}

export function parseSourceResponse(
  source: Pick<FeedSource, 'kind' | 'url' | 'htmlConfig' | 'jsonConfig'>,
  rawBody: string,
  finalUrl: string
): ParseResult {
  if (source.kind === 'rss') {
    try {
      return parseFeedDocument(rawBody, finalUrl);
    } catch (error) {
      // 如果用户把普通网页 URL 填进了 RSS 源，顺手探测页面中的 RSS <link>
      const doc = parseHtml(rawBody);
      const discovered = discoverFeeds(doc, finalUrl);
      if (discovered.length > 0) {
        const hint = discovered
          .map((d) => d.url)
          .slice(0, 2)
          .join('、');
        throw new Error(`该地址返回的是网页而非 Feed，检测到可用订阅源：${hint}`);
      }
      throw error;
    }
  }
  if (source.kind === 'web-html') {
    return scrapeHtmlDocument(rawBody, finalUrl, source.htmlConfig);
  }
  return scrapeJsonDocument(rawBody, finalUrl, source.jsonConfig);
}

export async function fetchAndParseSource(
  api: PluginRuntimeApi,
  source: Pick<
    FeedSource,
    'kind' | 'url' | 'userAgent' | 'request' | 'htmlConfig' | 'jsonConfig' | 'etag' | 'lastModified'
  >,
  timeoutSec: number
): Promise<{
  statusCode: number;
  finalUrl: string;
  parsed?: ParseResult;
  notModified: boolean;
  etag?: string;
  lastModified?: string;
}> {
  const url = validateSourceUrl(source.url);
  const requestUrl = new URL(url);
  for (const [key, value] of Object.entries(source.request?.queryParams ?? {})) {
    if (key.trim() && value.trim()) requestUrl.searchParams.set(key.trim(), value.trim());
  }
  const headers: Record<string, string> = {
    Accept: ACCEPT_HEADERS[source.kind],
  };
  for (const [name, value] of Object.entries(source.request?.headers ?? {})) {
    const normalized = name.trim().toLowerCase();
    if (SAFE_REQUEST_HEADERS.has(normalized) && value.trim()) headers[name.trim()] = value.trim();
  }
  if (source.userAgent?.trim()) {
    headers['User-Agent'] = source.userAgent.trim();
  }
  if (source.etag) headers['If-None-Match'] = source.etag;
  if (source.lastModified) headers['If-Modified-Since'] = source.lastModified;
  const timeoutMs = Math.min(Math.max(Math.round(timeoutSec * 1000), 3000), 60_000);
  async function fetchPage(pageUrl: string, pageHeaders: Record<string, string>) {
    return api.network.fetch({
      url: pageUrl,
      method: 'GET',
      headers: pageHeaders,
      responseType: 'text',
      followRedirects: true,
      timeoutMs,
      maxBytes: 2 * 1024 * 1024,
    });
  }

  const response = await fetchPage(requestUrl.toString(), headers);

  if (response.status === 304) {
    return {
      statusCode: response.status,
      finalUrl: response.finalUrl || requestUrl.toString(),
      notModified: true,
      etag: response.headers?.etag,
      lastModified: response.headers?.['last-modified'],
    };
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`目标站点返回异常状态码 HTTP ${response.status}`);
  }

  const finalUrl = response.finalUrl || requestUrl.toString();
  const bodyText =
    typeof response.body === 'string' ? response.body : JSON.stringify(response.body ?? '');
  const parsed = parseSourceResponse(source, bodyText, finalUrl);
  const pagination = source.request?.pagination;
  const maxPages = Math.max(1, Math.min(10, pagination?.maxPages ?? 1));
  if (maxPages > 1 && source.kind !== 'rss') {
    const allItems = [...parsed.items];
    const discoveredFeeds = [...parsed.discoveredFeeds];
    const seenUrls = new Set([finalUrl]);
    let nextUrl: string | undefined;
    let currentBody = bodyText;
    let currentUrl = finalUrl;
    for (let page = 1; page < maxPages; page += 1) {
      if (source.kind === 'web-json' && pagination?.nextUrlPath) {
        try {
          const payload = JSON.parse(currentBody) as unknown;
          nextUrl = resolveHttpUrl(
            String(readPath(payload, pagination.nextUrlPath) ?? ''),
            currentUrl
          );
        } catch {
          nextUrl = undefined;
        }
      } else if (source.kind === 'web-html' && pagination?.nextSelector) {
        const doc = parseHtml(currentBody);
        const nextLink = queryOne(doc, pagination.nextSelector);
        nextUrl = resolveHttpUrl(nextLink?.attrs.href || '', currentUrl);
      }
      if (!nextUrl || seenUrls.has(nextUrl)) break;
      seenUrls.add(nextUrl);
      const nextResponse = await fetchPage(nextUrl, headers);
      if (nextResponse.status < 200 || nextResponse.status >= 300) break;
      currentUrl = nextResponse.finalUrl || nextUrl;
      currentBody =
        typeof nextResponse.body === 'string'
          ? nextResponse.body
          : JSON.stringify(nextResponse.body ?? '');
      const nextParsed = parseSourceResponse(source, currentBody, currentUrl);
      allItems.push(...nextParsed.items);
      discoveredFeeds.push(...nextParsed.discoveredFeeds);
      nextUrl = undefined;
    }
    return {
      statusCode: response.status,
      finalUrl,
      parsed: {
        ...parsed,
        items: allItems,
        discoveredFeeds: discoveredFeeds.filter(
          (feed, index, list) => list.findIndex((item) => item.url === feed.url) === index
        ),
      },
      notModified: false,
      etag: response.headers?.etag,
      lastModified: response.headers?.['last-modified'],
    };
  }
  return {
    statusCode: response.status,
    finalUrl,
    parsed,
    notModified: false,
    etag: response.headers?.etag,
    lastModified: response.headers?.['last-modified'],
  };
}

export async function testScrapeSource(
  api: PluginRuntimeApi,
  source: Pick<
    FeedSource,
    'kind' | 'url' | 'userAgent' | 'request' | 'htmlConfig' | 'jsonConfig' | 'etag' | 'lastModified'
  >,
  timeoutSec: number
): Promise<TestScrapeResult> {
  try {
    const { statusCode, finalUrl, parsed, notModified } = await fetchAndParseSource(
      api,
      source,
      timeoutSec
    );
    if (notModified || !parsed) {
      return {
        ok: true,
        statusCode,
        finalUrl,
        totalCount: 0,
        preview: [],
        discoveredFeeds: [],
      };
    }
    return {
      ok: true,
      statusCode,
      finalUrl,
      feedTitle: parsed.feedTitle,
      totalCount: parsed.items.length,
      preview: parsed.items.slice(0, 5).map((item) => ({
        title: item.title,
        url: item.url,
        summary: item.summary,
        author: item.author,
        publishedAt: item.publishedAt,
      })),
      discoveredFeeds: parsed.discoveredFeeds,
    };
  } catch (error) {
    return {
      ok: false,
      totalCount: 0,
      preview: [],
      discoveredFeeds: [],
      error: formatFetchError(error),
    };
  }
}
