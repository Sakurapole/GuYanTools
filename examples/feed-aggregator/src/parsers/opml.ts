import { SOURCE_COLORS, type FeedSource } from '../types';
import { decodeEntities, normalizeWhitespace, resolveHttpUrl, stableHash } from './text';

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function exportSourcesToOpml(sources: FeedSource[]): string {
  const rssSources = sources.filter((s) => s.kind === 'rss');
  const groups = new Map<string, FeedSource[]>();
  for (const src of rssSources) {
    const cat = src.category || '默认分类';
    const list = groups.get(cat) ?? [];
    list.push(src);
    groups.set(cat, list);
  }

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>GuYanTools 信息源聚合订阅导出</title>',
    `    <dateCreated>${new Date().toUTCString()}</dateCreated>`,
    '  </head>',
    '  <body>',
  ];

  for (const [category, list] of groups) {
    lines.push(
      `    <outline text="${escapeXmlAttr(category)}" title="${escapeXmlAttr(category)}">`
    );
    for (const src of list) {
      const attrs = [
        'type="rss"',
        `text="${escapeXmlAttr(src.name)}"`,
        `title="${escapeXmlAttr(src.name)}"`,
        `xmlUrl="${escapeXmlAttr(src.url)}"`,
      ];
      if (src.siteUrl) attrs.push(`htmlUrl="${escapeXmlAttr(src.siteUrl)}"`);
      lines.push(`      <outline ${attrs.join(' ')} />`);
    }
    lines.push('    </outline>');
  }

  lines.push('  </body>', '</opml>');
  return lines.join('\n');
}

export function importSourcesFromOpml(opml: string): FeedSource[] {
  const results: FeedSource[] = [];
  const seen = new Set<string>();
  const outlineRegex = /<outline\b([^>]*?)\/?>/gi;
  let colorIndex = 0;

  for (const match of opml.matchAll(outlineRegex)) {
    const rawAttrs = match[1] ?? '';
    const attrs: Record<string, string> = {};
    for (const attr of rawAttrs.matchAll(/([a-zA-Z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[attr[1].toLowerCase()] = decodeEntities(attr[2] ?? attr[3] ?? '');
    }
    const xmlUrl = resolveHttpUrl(attrs.xmlurl, 'https://example.com/');
    if (!xmlUrl || seen.has(xmlUrl)) continue;
    seen.add(xmlUrl);

    const name = normalizeWhitespace(attrs.title || attrs.text || new URL(xmlUrl).hostname);
    const siteUrl = attrs.htmlurl ? resolveHttpUrl(attrs.htmlurl, xmlUrl) : undefined;
    const category = normalizeWhitespace(attrs.category || 'OPML 导入');
    const color = SOURCE_COLORS[colorIndex % SOURCE_COLORS.length];
    colorIndex += 1;

    results.push({
      id: `src-opml-${stableHash(xmlUrl)}`,
      name,
      kind: 'rss',
      url: xmlUrl,
      siteUrl: siteUrl || undefined,
      category,
      color,
      enabled: true,
      description: '通过 OPML 导入的 RSS 订阅源。',
      lastStatus: 'idle',
      itemCount: 0,
    });
  }

  return results;
}
