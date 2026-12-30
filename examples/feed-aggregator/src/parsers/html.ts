import type { DiscoveredFeed, HtmlScrapeConfig, ParsedArticle, ParseResult } from '../types';
import {
  decodeEntities,
  makeSummary,
  normalizeWhitespace,
  parseDateTimestamp,
  resolveHttpUrl,
} from './text';

export interface HtmlElement {
  tag: string;
  attrs: Record<string, string>;
  classes: string[];
  parent: HtmlElement | null;
  children: Array<HtmlElement | string>;
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const SKIP_CONTENT_TAGS = new Set(['script', 'style', 'noscript', 'template']);

function parseHtmlAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;
  for (const match of raw.matchAll(attrRegex)) {
    const name = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeEntities(val);
  }
  return attrs;
}

export function parseHtml(html: string): HtmlElement {
  const root: HtmlElement = {
    tag: '#document',
    attrs: {},
    classes: [],
    parent: null,
    children: [],
  };
  const stack: HtmlElement[] = [root];
  const len = html.length;
  let pos = 0;

  while (pos < len) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) {
      const text = decodeEntities(html.slice(pos));
      if (text) stack[stack.length - 1].children.push(text);
      break;
    }
    if (lt > pos) {
      const text = decodeEntities(html.slice(pos, lt));
      if (text) stack[stack.length - 1].children.push(text);
    }

    // 注释
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      pos = end === -1 ? len : end + 3;
      continue;
    }
    // DOCTYPE / XML 声明
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2);
      pos = end === -1 ? len : end + 1;
      continue;
    }
    // 闭合标签
    if (html[lt + 1] === '/') {
      const gt = html.indexOf('>', lt + 2);
      if (gt === -1) break;
      const closing = html
        .slice(lt + 2, gt)
        .trim()
        .toLowerCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].tag === closing) {
          stack.length = i;
          break;
        }
      }
      pos = gt + 1;
      continue;
    }

    // 开始标签（注意属性值中可能包含 '>'）
    const tagMatch = html.slice(lt + 1, lt + 64).match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!tagMatch) {
      stack[stack.length - 1].children.push('<');
      pos = lt + 1;
      continue;
    }
    const tag = tagMatch[1].toLowerCase();
    let cursor = lt + 1 + tag.length;
    let quote: string | null = null;
    while (cursor < len) {
      const ch = html[cursor];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      cursor += 1;
    }
    if (cursor >= len) break;

    const rawAttrs = html.slice(lt + 1 + tag.length, cursor);
    const selfClosing = rawAttrs.trimEnd().endsWith('/') || VOID_TAGS.has(tag);
    const attrs = parseHtmlAttrs(selfClosing ? rawAttrs.replace(/\/\s*$/, '') : rawAttrs);
    const classes = (attrs.class ?? '')
      .split(/\s+/)
      .map((c) => c.trim())
      .filter(Boolean);

    // 跳过 script/style/noscript/template 内部文本
    if (SKIP_CONTENT_TAGS.has(tag) && !selfClosing) {
      const closeRe = new RegExp(`<\\/\\s*${tag}\\s*>`, 'i');
      const rest = html.slice(cursor + 1);
      const found = closeRe.exec(rest);
      pos = found ? cursor + 1 + found.index + found[0].length : len;
      continue;
    }

    const parent = stack[stack.length - 1];
    const el: HtmlElement = { tag, attrs, classes, parent, children: [] };
    parent.children.push(el);
    if (!selfClosing) {
      stack.push(el);
    }
    pos = cursor + 1;
  }

  return root;
}

export function elementText(el: HtmlElement): string {
  const parts: string[] = [];
  function walk(node: HtmlElement | string) {
    if (typeof node === 'string') {
      parts.push(node);
      return;
    }
    if (node.tag === 'br') {
      parts.push('\n');
      return;
    }
    for (const child of node.children) walk(child);
    if (['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'tr', 'article'].includes(node.tag)) {
      parts.push(' ');
    }
  }
  walk(el);
  return normalizeWhitespace(parts.join(''));
}

interface AttrCondition {
  name: string;
  op?: '=' | '*=' | '^=' | '$=';
  value?: string;
}

interface SimpleSelector {
  tag?: string;
  id?: string;
  classes: string[];
  attrs: AttrCondition[];
  firstChild?: boolean;
  nthChild?: number;
}

interface SelectorPart {
  combinator: ' ' | '>' | '+';
  simple: SimpleSelector;
}

function parseSimpleSelector(raw: string): SimpleSelector {
  const simple: SimpleSelector = { classes: [], attrs: [] };
  let rest = raw.trim();
  const tagMatch = rest.match(/^(\*|[a-zA-Z][a-zA-Z0-9-]*)/);
  if (tagMatch) {
    if (tagMatch[1] !== '*') simple.tag = tagMatch[1].toLowerCase();
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length) {
    if (rest.startsWith('#')) {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m) break;
      simple.id = m[1];
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith('.')) {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m) break;
      simple.classes.push(m[1]);
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith('[')) {
      const m = rest.match(
        /^\[([a-zA-Z0-9_:-]+)(?:(\*=|\^=|\$=|=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/
      );
      if (!m) break;
      simple.attrs.push({
        name: m[1].toLowerCase(),
        op: m[2] as AttrCondition['op'],
        value: m[3] ?? m[4] ?? m[5],
      });
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith(':first-child')) {
      simple.firstChild = true;
      rest = rest.slice(':first-child'.length);
    } else if (rest.startsWith(':nth-child(')) {
      const m = rest.match(/^:nth-child\(\s*(\d+)\s*\)/);
      if (!m) break;
      simple.nthChild = Number(m[1]);
      rest = rest.slice(m[0].length);
    } else {
      break;
    }
  }
  return simple;
}

function parseComplexSelector(raw: string): SelectorPart[] {
  const parts: SelectorPart[] = [];
  const tokens: string[] = [];
  let current = '';
  let inBracket = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '[') inBracket = true;
    if (ch === ']') inBracket = false;
    if (!inBracket && (ch === '>' || ch === '+')) {
      if (current.trim()) tokens.push(current.trim());
      tokens.push(ch);
      current = '';
    } else if (!inBracket && /\s/.test(ch)) {
      if (current.trim()) {
        tokens.push(current.trim());
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.trim()) tokens.push(current.trim());

  let combinator: ' ' | '>' | '+' = ' ';
  for (const token of tokens) {
    if (token === '>' || token === '+') {
      combinator = token;
    } else {
      parts.push({ combinator, simple: parseSimpleSelector(token) });
      combinator = ' ';
    }
  }
  return parts;
}

function elementSiblings(el: HtmlElement): HtmlElement[] {
  if (!el.parent) return [];
  return el.parent.children.filter((c): c is HtmlElement => typeof c !== 'string');
}

function matchesSimple(el: HtmlElement, sel: SimpleSelector): boolean {
  if (sel.tag && el.tag !== sel.tag) return false;
  if (sel.id && el.attrs.id !== sel.id) return false;
  for (const cls of sel.classes) {
    if (!el.classes.includes(cls)) return false;
  }
  for (const cond of sel.attrs) {
    const actual = el.attrs[cond.name];
    if (actual === undefined) return false;
    if (cond.op && cond.value !== undefined) {
      if (cond.op === '=' && actual !== cond.value) return false;
      if (cond.op === '*=' && !actual.includes(cond.value)) return false;
      if (cond.op === '^=' && !actual.startsWith(cond.value)) return false;
      if (cond.op === '$=' && !actual.endsWith(cond.value)) return false;
    }
  }
  if (sel.firstChild || sel.nthChild !== undefined) {
    const sibs = elementSiblings(el);
    const idx = sibs.indexOf(el) + 1;
    if (sel.firstChild && idx !== 1) return false;
    if (sel.nthChild !== undefined && idx !== sel.nthChild) return false;
  }
  return true;
}

function matchesComplex(el: HtmlElement, parts: SelectorPart[], scopeRoot: HtmlElement): boolean {
  if (!parts.length) return false;
  function matchFrom(node: HtmlElement, index: number): boolean {
    if (!matchesSimple(node, parts[index].simple)) return false;
    if (index === 0) return true;
    const comb = parts[index].combinator;
    if (comb === '>') {
      return !!node.parent && node.parent !== scopeRoot && matchFrom(node.parent, index - 1);
    }
    if (comb === '+') {
      const sibs = elementSiblings(node);
      const pos = sibs.indexOf(node);
      return pos > 0 && matchFrom(sibs[pos - 1], index - 1);
    }
    let parent = node.parent;
    while (parent && parent !== scopeRoot) {
      if (matchFrom(parent, index - 1)) return true;
      parent = parent.parent;
    }
    return false;
  }
  return matchFrom(el, parts.length - 1);
}

export function queryAll(root: HtmlElement, selectorList: string): HtmlElement[] {
  const trimmed = selectorList.trim();
  if (!trimmed) return [];
  const groups = trimmed
    .split(',')
    .map((s) => parseComplexSelector(s))
    .filter((p) => p.length > 0);
  if (!groups.length) return [];

  const matched: HtmlElement[] = [];
  function walk(node: HtmlElement) {
    for (const child of node.children) {
      if (typeof child === 'string') continue;
      if (groups.some((parts) => matchesComplex(child, parts, root))) {
        matched.push(child);
      }
      walk(child);
    }
  }
  walk(root);
  return matched;
}

export function queryOne(root: HtmlElement, selectorList: string): HtmlElement | undefined {
  return queryAll(root, selectorList)[0];
}

export function discoverFeeds(doc: HtmlElement, baseUrl: string): DiscoveredFeed[] {
  const links = queryAll(doc, 'link');
  const seen = new Set<string>();
  const results: DiscoveredFeed[] = [];
  for (const link of links) {
    const rel = (link.attrs.rel ?? '').toLowerCase();
    const type = (link.attrs.type ?? '').toLowerCase();
    const isFeed =
      rel.includes('alternate') &&
      (type.includes('rss') ||
        type.includes('atom') ||
        type.includes('feed+json') ||
        type.includes('xml'));
    if (!isFeed) continue;
    const url = resolveHttpUrl(link.attrs.href, baseUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    results.push({
      url,
      title: normalizeWhitespace(link.attrs.title || '发现的订阅源'),
      type: type || 'application/rss+xml',
    });
  }
  return results;
}

function compileOptionalRegex(pattern: string | undefined): RegExp | undefined {
  const trimmed = pattern?.trim();
  if (!trimmed) return undefined;
  try {
    return new RegExp(trimmed, 'i');
  } catch {
    return undefined;
  }
}

function isNoiseLink(title: string, url: string): boolean {
  if (title.length < 6) return true;
  if (
    /^(首页|登录|注册|关于|联系我们|隐私政策|更多|下一页|上一页|home|login|sign in|sign up|about|contact|privacy|terms|more|next|prev)$/i.test(
      title
    )
  ) {
    return true;
  }
  if (/#/.test(url) && url.endsWith('#')) return true;
  return false;
}

function extractAutoArticles(doc: HtmlElement, baseUrl: string): ParsedArticle[] {
  const items: ParsedArticle[] = [];
  const seen = new Set<string>();

  // 策略 1：语义化 <article> 容器
  const articles = queryAll(doc, 'article');
  for (const article of articles) {
    const headingLink = queryOne(article, 'h1 a, h2 a, h3 a, h4 a') ?? queryOne(article, 'a[href]');
    if (!headingLink) continue;
    const url = resolveHttpUrl(headingLink.attrs.href, baseUrl);
    const title = elementText(headingLink);
    if (!url || !title || seen.has(url) || isNoiseLink(title, url)) continue;
    seen.add(url);
    const para = queryOne(article, 'p');
    const timeEl = queryOne(article, 'time');
    const summary = para ? makeSummary(elementText(para)) : '';
    const publishedAt = parseDateTimestamp(
      timeEl?.attrs.datetime || (timeEl ? elementText(timeEl) : '')
    );
    items.push({
      title,
      url,
      summary,
      content: summary || title,
      contentFormat: 'text',
      publishedAt,
      categories: [],
    });
  }
  if (items.length >= 3) return items;

  // 策略 2：标题内链接 h1/h2/h3/h4 a
  const headingLinks = queryAll(doc, 'h1 a, h2 a, h3 a, h4 a');
  for (const link of headingLinks) {
    const url = resolveHttpUrl(link.attrs.href, baseUrl);
    const title = elementText(link);
    if (!url || !title || seen.has(url) || isNoiseLink(title, url)) continue;
    seen.add(url);
    const container = link.parent?.parent;
    const siblingP = container ? queryOne(container, 'p') : undefined;
    const summary = siblingP ? makeSummary(elementText(siblingP)) : '';
    items.push({
      title,
      url,
      summary,
      content: summary || title,
      contentFormat: 'text',
      categories: [],
    });
  }
  if (items.length >= 3) return items;

  // 策略 3：主区域高质量 <a> 链接回退
  const mainScope = queryOne(doc, 'main, [role="main"]') ?? doc;
  const links = queryAll(mainScope, 'a');
  for (const link of links) {
    const url = resolveHttpUrl(link.attrs.href, baseUrl);
    const title = elementText(link);
    if (!url || !title || title.length < 10 || seen.has(url) || isNoiseLink(title, url)) continue;
    seen.add(url);
    items.push({
      title,
      url,
      summary: '',
      content: title,
      contentFormat: 'text',
      categories: [],
    });
    if (items.length >= 40) break;
  }
  return items;
}

export function scrapeHtmlDocument(
  html: string,
  baseUrl: string,
  config?: HtmlScrapeConfig
): ParseResult {
  const doc = parseHtml(html);
  const titleEl = queryOne(doc, 'title');
  const feedTitle = titleEl ? elementText(titleEl) : undefined;
  const discoveredFeeds = discoverFeeds(doc, baseUrl);
  const includeRe = compileOptionalRegex(config?.includePattern);
  const excludeRe = compileOptionalRegex(config?.excludePattern);

  let items: ParsedArticle[] = [];

  if (!config || config.mode === 'auto' || !config.listSelector?.trim()) {
    items = extractAutoArticles(doc, baseUrl);
  } else {
    const containers = queryAll(doc, config.listSelector);
    const seen = new Set<string>();
    const linkAttr = config.linkAttr?.trim().toLowerCase() || 'href';

    for (const container of containers) {
      const linkEl = config.linkSelector?.trim()
        ? queryOne(container, config.linkSelector)
        : container.tag === 'a'
          ? container
          : queryOne(container, 'a');
      const titleElNode = config.titleSelector?.trim()
        ? queryOne(container, config.titleSelector)
        : (linkEl ?? container);
      const summaryEl = config.summarySelector?.trim()
        ? queryOne(container, config.summarySelector)
        : undefined;
      const timeEl = config.timeSelector?.trim()
        ? queryOne(container, config.timeSelector)
        : undefined;
      const authorEl = config.authorSelector?.trim()
        ? queryOne(container, config.authorSelector)
        : undefined;

      const title = titleElNode ? elementText(titleElNode) : '';
      const rawLink = linkEl?.attrs[linkAttr] ?? container.attrs[linkAttr] ?? '';
      const url = resolveHttpUrl(rawLink, baseUrl);
      const dedupKey = `${url}|${title}`.toLowerCase();
      if (!title || seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const summary = summaryEl ? makeSummary(elementText(summaryEl)) : '';
      const publishedAt = timeEl
        ? parseDateTimestamp(timeEl.attrs.datetime || timeEl.attrs.title || elementText(timeEl))
        : undefined;
      const author = authorEl ? elementText(authorEl) : undefined;

      items.push({
        title,
        url: url || baseUrl,
        summary,
        content: summary || title,
        contentFormat: 'text',
        author: author || undefined,
        publishedAt,
        categories: [],
      });
    }
  }

  if (includeRe || excludeRe) {
    items = items.filter((item) => {
      const target = `${item.title} ${item.url}`;
      if (includeRe && !includeRe.test(target)) return false;
      if (excludeRe && excludeRe.test(target)) return false;
      return true;
    });
  }

  return {
    feedTitle: feedTitle || undefined,
    siteUrl: baseUrl,
    items,
    discoveredFeeds,
  };
}
