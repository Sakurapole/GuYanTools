import type { FeedMedia, ParsedArticle, ParseResult } from '../types';
import {
  decodeEntities,
  htmlToPlainText,
  makeSummary,
  normalizeWhitespace,
  parseDateTimestamp,
  readArticleBody,
  resolveHttpUrl,
} from './text';

interface XmlNode {
  tag: string;
  localName: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+))/g;
  for (const match of raw.matchAll(attrRegex)) {
    const name = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeEntities(val);
  }
  return attrs;
}

function localNameOf(tag: string): string {
  const lower = tag.toLowerCase();
  const idx = lower.indexOf(':');
  return idx >= 0 ? lower.slice(idx + 1) : lower;
}

function parseXmlDocument(xml: string): XmlNode {
  const cleaned = xml
    .replace(/^\uFEFF/, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '');

  const root: XmlNode = { tag: '#root', localName: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];

  const tokenRegex =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\/([a-zA-Z_][\w:.-]*)\s*>|<([a-zA-Z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;

  for (const match of cleaned.matchAll(tokenRegex)) {
    const current = stack[stack.length - 1];
    if (match[1] !== undefined) {
      current.text += match[1];
    } else if (match[2] !== undefined) {
      const closing = match[2].toLowerCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].tag === closing) {
          stack.length = i;
          break;
        }
      }
    } else if (match[3] !== undefined) {
      const tag = match[3].toLowerCase();
      const node: XmlNode = {
        tag,
        localName: localNameOf(tag),
        attrs: parseAttributes(match[4] ?? ''),
        children: [],
        text: '',
      };
      current.children.push(node);
      if (!match[5]) {
        stack.push(node);
      }
    } else if (match[6] !== undefined) {
      current.text += decodeEntities(match[6]);
    }
  }
  return root;
}

function nodeText(node: XmlNode | undefined): string {
  if (!node) return '';
  if (!node.children.length) return node.text;
  const parts: string[] = [];
  if (node.text) parts.push(node.text);
  for (const child of node.children) {
    parts.push(nodeText(child));
  }
  return parts.join('');
}

function findChild(node: XmlNode, ...names: string[]): XmlNode | undefined {
  const targets = new Set(names.map((n) => n.toLowerCase()));
  return node.children.find((child) => targets.has(child.tag) || targets.has(child.localName));
}

function findChildren(node: XmlNode, ...names: string[]): XmlNode[] {
  const targets = new Set(names.map((n) => n.toLowerCase()));
  return node.children.filter((child) => targets.has(child.tag) || targets.has(child.localName));
}

function parseMediaNodes(nodes: XmlNode[], baseUrl: string): FeedMedia[] {
  const result: FeedMedia[] = [];
  for (const node of nodes) {
    const rawUrl = node.attrs.url || node.attrs.href || node.attrs.src || nodeText(node);
    const url = resolveHttpUrl(rawUrl, baseUrl);
    if (!url) continue;
    const length = Number(node.attrs.length || node.attrs.file_size || node.attrs.size_in_bytes);
    result.push({
      url,
      type: node.attrs.type || node.attrs.medium || undefined,
      length: Number.isFinite(length) && length > 0 ? length : undefined,
      title:
        normalizeWhitespace(node.attrs.title || nodeText(findChild(node, 'title')) || '') ||
        undefined,
    });
  }
  return result;
}

function pickAtomLink(node: XmlNode, baseUrl: string): string {
  const links = findChildren(node, 'link');
  const preferred =
    links.find((l) => !l.attrs.rel || l.attrs.rel === 'alternate') ??
    links.find((l) => l.attrs.href) ??
    links[0];
  if (!preferred) return '';
  const href = preferred.attrs.href || nodeText(preferred);
  return resolveHttpUrl(href, baseUrl);
}

function parseJsonFeed(text: string, baseUrl: string): ParseResult | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const obj = data as Record<string, unknown>;
  if (!Array.isArray(obj.items)) return null;

  const items: ParsedArticle[] = [];
  for (const raw of obj.items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const body =
      typeof item.content_html === 'string' && item.content_html.trim()
        ? readArticleBody(item.content_html, true)
        : readArticleBody(String(item.content_text ?? item.summary ?? ''), false);
    const title = normalizeWhitespace(String(item.title ?? makeSummary(body.content, 80)));
    const url = resolveHttpUrl(String(item.url ?? item.external_url ?? ''), baseUrl);
    if (!title && !url) continue;
    const summary = makeSummary(String(item.summary ?? body.content));
    const authorField =
      typeof item.author === 'object' && item.author
        ? String((item.author as Record<string, unknown>).name ?? '')
        : Array.isArray(item.authors) && item.authors[0] && typeof item.authors[0] === 'object'
          ? String((item.authors[0] as Record<string, unknown>).name ?? '')
          : '';
    const categories = Array.isArray(item.tags)
      ? item.tags.map((t) => normalizeWhitespace(String(t))).filter(Boolean)
      : [];
    const media: FeedMedia[] = [];
    if (typeof item.image === 'string') {
      const imageUrl = resolveHttpUrl(item.image, baseUrl);
      if (imageUrl) media.push({ url: imageUrl, type: 'image/*' });
    } else if (item.image && typeof item.image === 'object') {
      const imageUrl = resolveHttpUrl(
        String((item.image as Record<string, unknown>).url ?? ''),
        baseUrl
      );
      if (imageUrl) media.push({ url: imageUrl, type: 'image/*' });
    }
    if (Array.isArray(item.attachments)) {
      for (const rawAttachment of item.attachments) {
        if (!rawAttachment || typeof rawAttachment !== 'object') continue;
        const attachment = rawAttachment as Record<string, unknown>;
        const mediaUrl = resolveHttpUrl(String(attachment.url ?? ''), baseUrl);
        if (!mediaUrl) continue;
        const size = Number(attachment.size_in_bytes);
        media.push({
          url: mediaUrl,
          type: typeof attachment.mime_type === 'string' ? attachment.mime_type : undefined,
          length: Number.isFinite(size) && size > 0 ? size : undefined,
          title: typeof attachment.title === 'string' ? attachment.title : undefined,
        });
      }
    }
    items.push({
      guid: item.id !== undefined ? String(item.id) : undefined,
      title: title || url,
      url,
      summary,
      ...body,
      content: body.content || summary,
      imageUrl: media.find((entry) => entry.type?.startsWith('image/'))?.url,
      media,
      author: normalizeWhitespace(authorField) || undefined,
      publishedAt: parseDateTimestamp(item.date_published ?? item.date_modified),
      categories,
    });
  }

  return {
    feedTitle: typeof obj.title === 'string' ? normalizeWhitespace(obj.title) : undefined,
    feedDescription:
      typeof obj.description === 'string' ? normalizeWhitespace(obj.description) : undefined,
    siteUrl:
      typeof obj.home_page_url === 'string'
        ? resolveHttpUrl(obj.home_page_url, baseUrl)
        : undefined,
    items,
    discoveredFeeds: [],
  };
}

export function parseFeedDocument(rawBody: string, baseUrl: string): ParseResult {
  const trimmed = rawBody.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('订阅源返回内容为空');
  }

  // 支持 JSON Feed 1.0 / 1.1
  if (trimmed.startsWith('{')) {
    const jsonFeed = parseJsonFeed(trimmed, baseUrl);
    if (jsonFeed) return jsonFeed;
  }

  const doc = parseXmlDocument(trimmed);
  const top = doc.children[0];
  if (!top) {
    throw new Error('无法识别的 Feed 文档格式，请确认地址是有效的 RSS、Atom 或 JSON Feed');
  }

  // Atom 1.0
  if (top.localName === 'feed') {
    const feedTitle = normalizeWhitespace(htmlToPlainText(nodeText(findChild(top, 'title')), 200));
    const feedDescription = normalizeWhitespace(
      htmlToPlainText(nodeText(findChild(top, 'subtitle', 'tagline')), 400)
    );
    const siteUrl = pickAtomLink(top, baseUrl);
    const entries = findChildren(top, 'entry');
    const items: ParsedArticle[] = [];

    for (const entry of entries) {
      const title = normalizeWhitespace(htmlToPlainText(nodeText(findChild(entry, 'title')), 300));
      const url = pickAtomLink(entry, siteUrl || baseUrl);
      const bodyNode = ['content', 'summary', 'description']
        .map((tag) => findChild(entry, tag))
        .find((node) => nodeText(node).trim());
      const bodyType = bodyNode?.attrs.type?.toLowerCase();
      const body = readArticleBody(
        nodeText(bodyNode),
        bodyType === 'html' || bodyType === 'xhtml' ? true : undefined
      );
      const rawSummary = nodeText(findChild(entry, 'summary'));
      const summary = makeSummary(rawSummary ? htmlToPlainText(rawSummary, 800) : body.content);
      const authorNode = findChild(entry, 'author');
      const author = normalizeWhitespace(
        nodeText(authorNode ? (findChild(authorNode, 'name') ?? authorNode) : undefined)
      );
      const publishedAt = parseDateTimestamp(
        nodeText(findChild(entry, 'published', 'updated', 'issued', 'created', 'dc:date'))
      );
      const guid = normalizeWhitespace(nodeText(findChild(entry, 'id')));
      const categories = findChildren(entry, 'category')
        .map((c) => normalizeWhitespace(c.attrs.label || c.attrs.term || nodeText(c)))
        .filter(Boolean);
      const media = parseMediaNodes(
        findChildren(entry, 'enclosure', 'media:content', 'content', 'link').filter(
          (node) =>
            node.tag === 'enclosure' ||
            node.localName === 'content' ||
            node.attrs.rel === 'enclosure'
        ),
        siteUrl || baseUrl
      );

      if (!title && !url) continue;
      items.push({
        guid: guid || undefined,
        title: title || url,
        url,
        summary,
        ...body,
        content: body.content || summary,
        imageUrl: media.find((entry) => entry.type?.startsWith('image/'))?.url,
        media,
        author: author || undefined,
        publishedAt,
        categories: [...new Set(categories)].slice(0, 6),
      });
    }

    return {
      feedTitle: feedTitle || undefined,
      feedDescription: feedDescription || undefined,
      siteUrl: siteUrl || undefined,
      items,
      discoveredFeeds: [],
    };
  }

  // RSS 2.0 或 RDF / RSS 1.0
  const channel =
    top.localName === 'channel'
      ? top
      : (findChild(top, 'channel') ?? (top.localName === 'rdf' ? top : undefined));

  if (!channel) {
    throw new Error('文档中未找到 RSS channel 或 Atom feed 节点');
  }

  const feedTitle = normalizeWhitespace(
    htmlToPlainText(nodeText(findChild(channel, 'title')), 200)
  );
  const feedDescription = normalizeWhitespace(
    htmlToPlainText(nodeText(findChild(channel, 'description')), 400)
  );
  const siteUrl = resolveHttpUrl(nodeText(findChild(channel, 'link')), baseUrl);

  let rawItems = findChildren(channel, 'item');
  if (!rawItems.length && top !== channel) {
    // RDF (RSS 1.0) 中 <item> 与 <channel> 同级
    rawItems = findChildren(top, 'item');
  }

  const items: ParsedArticle[] = [];
  for (const item of rawItems) {
    const title = normalizeWhitespace(htmlToPlainText(nodeText(findChild(item, 'title')), 300));
    const linkNode = findChild(item, 'link');
    const url = resolveHttpUrl(linkNode?.attrs.href || nodeText(linkNode), siteUrl || baseUrl);
    const encoded = nodeText(findChild(item, 'content:encoded', 'encoded'));
    const description = nodeText(findChild(item, 'description', 'summary'));
    const body = readArticleBody(encoded || description);
    const summary = makeSummary(description ? htmlToPlainText(description, 800) : body.content);
    const author = normalizeWhitespace(
      htmlToPlainText(nodeText(findChild(item, 'dc:creator', 'creator', 'author')), 120)
    );
    const publishedAt = parseDateTimestamp(
      nodeText(findChild(item, 'pubdate', 'dc:date', 'date', 'published', 'updated'))
    );
    const guid = normalizeWhitespace(nodeText(findChild(item, 'guid', 'id')));
    const categories = findChildren(item, 'category', 'dc:subject')
      .map((c) => normalizeWhitespace(nodeText(c)))
      .filter(Boolean);
    const media = parseMediaNodes(
      findChildren(item, 'enclosure', 'media:content', 'content', 'thumbnail').filter(
        (node) =>
          node.tag === 'enclosure' || node.localName === 'content' || node.localName === 'thumbnail'
      ),
      siteUrl || baseUrl
    );

    if (!title && !url) continue;
    items.push({
      guid: guid || undefined,
      title: title || url,
      url,
      summary,
      ...body,
      content: body.content || summary,
      imageUrl: media.find((entry) => entry.type?.startsWith('image/'))?.url,
      media,
      author: author || undefined,
      publishedAt,
      categories: [...new Set(categories)].slice(0, 6),
    });
  }

  return {
    feedTitle: feedTitle || undefined,
    feedDescription: feedDescription || undefined,
    siteUrl: siteUrl || undefined,
    items,
    discoveredFeeds: [],
  };
}
