import { marked, type Token, type Tokens } from 'marked';
import { sanitizeKnowledgeMarkdownHtml } from '../Knowledge/utils/markdown_sanitize';

export interface DocHtmlBlock {
  kind: 'html';
  id: string;
  html: string;
}

export interface DocCodeBlock {
  kind: 'code';
  id: string;
  lang: string;
  langLabel: string;
  raw: string;
  lines: string[];
  lineCount: number;
}

export interface DocTableBlock {
  kind: 'table';
  id: string;
  html: string;
}

export type DocBlock = DocHtmlBlock | DocCodeBlock | DocTableBlock;

export interface DocSection {
  id: string;
  index: number;
  title: string;
  markdown: string;
  blocks: DocBlock[];
}

export interface DocPageInput {
  id: string;
  label: string;
  badge: string;
  description: string;
  source: string;
}

export interface DocPage {
  id: string;
  label: string;
  badge: string;
  description: string;
  title: string;
  intro: string;
  introBlocks: DocBlock[];
  sections: DocSection[];
  readingMinutes: number;
}

export interface DocSearchHit {
  key: string;
  doc: DocPage;
  section?: DocSection;
  title: string;
  snippet: string;
}

export interface CodeLanguageMeta {
  lang: string;
  label: string;
  shortTag: string;
}

const LANGUAGE_MAP: Record<string, CodeLanguageMeta> = {
  rust: { lang: 'rust', label: 'Rust', shortTag: 'RS' },
  rs: { lang: 'rust', label: 'Rust', shortTag: 'RS' },
  ts: { lang: 'ts', label: 'TypeScript', shortTag: 'TS' },
  typescript: { lang: 'ts', label: 'TypeScript', shortTag: 'TS' },
  js: { lang: 'js', label: 'JavaScript', shortTag: 'JS' },
  javascript: { lang: 'js', label: 'JavaScript', shortTag: 'JS' },
  json: { lang: 'json', label: 'JSON', shortTag: 'JSON' },
  vue: { lang: 'vue', label: 'Vue SFC', shortTag: 'VUE' },
  html: { lang: 'html', label: 'HTML', shortTag: 'HTML' },
  xml: { lang: 'html', label: 'XML', shortTag: 'XML' },
  md: { lang: 'md', label: 'Markdown', shortTag: 'MD' },
  markdown: { lang: 'md', label: 'Markdown', shortTag: 'MD' },
  powershell: { lang: 'shell', label: 'PowerShell', shortTag: 'PS1' },
  ps1: { lang: 'shell', label: 'PowerShell', shortTag: 'PS1' },
  bash: { lang: 'shell', label: 'Shell', shortTag: 'SH' },
  sh: { lang: 'shell', label: 'Shell', shortTag: 'SH' },
  shell: { lang: 'shell', label: 'Shell', shortTag: 'SH' },
  text: { lang: 'text', label: 'Plain Text', shortTag: 'TXT' },
  plaintext: { lang: 'text', label: 'Plain Text', shortTag: 'TXT' },
  txt: { lang: 'text', label: 'Plain Text', shortTag: 'TXT' },
};

export function resolveCodeLanguage(rawLang?: string): CodeLanguageMeta {
  const normalized = (rawLang ?? '').trim().toLowerCase();
  if (normalized && LANGUAGE_MAP[normalized]) {
    return LANGUAGE_MAP[normalized];
  }
  if (normalized) {
    return {
      lang: normalized,
      label: normalized.toUpperCase(),
      shortTag: normalized.slice(0, 4).toUpperCase(),
    };
  }
  return { lang: 'text', label: 'Code', shortTag: 'CODE' };
}

export function detectFileLanguage(filePath: string): CodeLanguageMeta {
  const lower = filePath.toLowerCase();
  const dotIndex = lower.lastIndexOf('.');
  const ext = dotIndex >= 0 ? lower.slice(dotIndex + 1) : '';
  return resolveCodeLanguage(ext);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const CODE_TOKEN_PATTERN =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->)|(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|(<\/?[A-Za-z][A-Za-z0-9-]*|\/?>)|(\b(?:import|from|export|default|const|let|var|function|async|await|return|if|else|for|of|in|try|catch|finally|throw|new|true|false|null|undefined|as|type|interface|extends|typeof|void)\b)|(\b(?:Promise|Record|Array|Error|CustomEvent|Event|HTMLElement|PluginRuntimeApi|Window|String|Number|Boolean)\b)|((?:@|:|v-|#)[A-Za-z0-9_.-]+|\b[A-Za-z_][A-Za-z0-9_-]*(?=\s*:))|(\b\d+(?:\.\d+)?\b)/g;

const JSON_TOKEN_PATTERN =
  /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?\b)/g;

const SHELL_TOKEN_PATTERN =
  /(#[^\n]*)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|(\s--?[A-Za-z0-9-]+)|(\b(?:pnpm|npm|npx|node|git|Set-Location|cd|run|install|build|validate|pack|publish|dev|create)\b)/g;

const TREE_TOKEN_PATTERN =
  /(#[^\n]*)|([├└│─]+)|([A-Za-z0-9._-]+\/)/g;

function highlightCodeLineDefault(line: string): string {
  let html = '';
  let lastIndex = 0;
  CODE_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CODE_TOKEN_PATTERN.exec(line)) !== null) {
    if (match.index > lastIndex) {
      html += escapeHtml(line.slice(lastIndex, match.index));
    }
    const [full, comment, str, tag, keyword, typeName, propOrDir, num] = match;
    let tokenClass = '';
    if (comment) tokenClass = 'comment';
    else if (str) tokenClass = 'string';
    else if (tag) tokenClass = 'tag';
    else if (keyword) tokenClass = 'keyword';
    else if (typeName) tokenClass = 'type';
    else if (propOrDir) tokenClass = 'attr';
    else if (num) tokenClass = 'number';

    html += tokenClass
      ? `<span class="pd-tok pd-tok--${tokenClass}">${escapeHtml(full)}</span>`
      : escapeHtml(full);
    lastIndex = match.index + full.length;
  }
  if (lastIndex < line.length) {
    html += escapeHtml(line.slice(lastIndex));
  }
  return html;
}

function highlightJsonLine(line: string): string {
  let html = '';
  let lastIndex = 0;
  JSON_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = JSON_TOKEN_PATTERN.exec(line)) !== null) {
    if (match.index > lastIndex) {
      html += escapeHtml(line.slice(lastIndex, match.index));
    }
    const [full, str, colon, boolOrNull, num] = match;
    if (str && colon) {
      html += `<span class="pd-tok pd-tok--attr">${escapeHtml(str)}</span>${escapeHtml(colon)}`;
    } else if (str) {
      html += `<span class="pd-tok pd-tok--string">${escapeHtml(str)}</span>`;
    } else if (boolOrNull) {
      html += `<span class="pd-tok pd-tok--keyword">${escapeHtml(boolOrNull)}</span>`;
    } else if (num) {
      html += `<span class="pd-tok pd-tok--number">${escapeHtml(num)}</span>`;
    } else {
      html += escapeHtml(full);
    }
    lastIndex = match.index + full.length;
  }
  if (lastIndex < line.length) {
    html += escapeHtml(line.slice(lastIndex));
  }
  return html;
}

function highlightShellLine(line: string): string {
  let html = '';
  let lastIndex = 0;
  SHELL_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SHELL_TOKEN_PATTERN.exec(line)) !== null) {
    if (match.index > lastIndex) {
      html += escapeHtml(line.slice(lastIndex, match.index));
    }
    const [full, comment, str, flag, command] = match;
    if (comment) {
      html += `<span class="pd-tok pd-tok--comment">${escapeHtml(comment)}</span>`;
    } else if (str) {
      html += `<span class="pd-tok pd-tok--string">${escapeHtml(str)}</span>`;
    } else if (flag) {
      const leadingSpace = /^\s+/.exec(flag)?.[0] ?? '';
      const flagToken = flag.slice(leadingSpace.length);
      html += `${escapeHtml(leadingSpace)}<span class="pd-tok pd-tok--attr">${escapeHtml(flagToken)}</span>`;
    } else if (command) {
      html += `<span class="pd-tok pd-tok--keyword">${escapeHtml(command)}</span>`;
    } else {
      html += escapeHtml(full);
    }
    lastIndex = match.index + full.length;
  }
  if (lastIndex < line.length) {
    html += escapeHtml(line.slice(lastIndex));
  }
  return html;
}

function highlightTreeOrTextLine(line: string): string {
  let html = '';
  let lastIndex = 0;
  TREE_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TREE_TOKEN_PATTERN.exec(line)) !== null) {
    if (match.index > lastIndex) {
      html += escapeHtml(line.slice(lastIndex, match.index));
    }
    const [full, comment, connector, directory] = match;
    if (comment) {
      html += `<span class="pd-tok pd-tok--comment">${escapeHtml(comment)}</span>`;
    } else if (connector) {
      html += `<span class="pd-tok pd-tok--muted">${escapeHtml(connector)}</span>`;
    } else if (directory) {
      html += `<span class="pd-tok pd-tok--tag">${escapeHtml(directory)}</span>`;
    } else {
      html += escapeHtml(full);
    }
    lastIndex = match.index + full.length;
  }
  if (lastIndex < line.length) {
    html += escapeHtml(line.slice(lastIndex));
  }
  return html;
}

export function highlightPluginCodeLines(code: string, rawLang?: string): string[] {
  const { lang } = resolveCodeLanguage(rawLang);
  const normalized = code.replace(/\r\n/g, '\n');
  return normalized.split('\n').map((line) => {
    if (!line) return ' ';
    if (lang === 'json') return highlightJsonLine(line);
    if (lang === 'shell') return highlightShellLine(line);
    if (lang === 'text') return highlightTreeOrTextLine(line);
    return highlightCodeLineDefault(line);
  });
}

function renderTokensToSafeHtml(tokens: Token[]): string {
  if (!tokens.length) return '';
  const rawHtml = marked.parser(tokens, { gfm: true });
  return sanitizeKnowledgeMarkdownHtml(rawHtml);
}

export function parseMarkdownBlocks(markdown: string, idPrefix: string): DocBlock[] {
  const trimmed = markdown.trim();
  if (!trimmed) return [];

  const tokens = marked.lexer(trimmed, { gfm: true });
  const blocks: DocBlock[] = [];
  let htmlBuffer: Token[] = [];

  const flushHtml = () => {
    if (!htmlBuffer.length) return;
    const html = renderTokensToSafeHtml(htmlBuffer).trim();
    htmlBuffer = [];
    if (!html) return;
    blocks.push({
      kind: 'html',
      id: `${idPrefix}-html-${blocks.length + 1}`,
      html,
    });
  };

  for (const token of tokens) {
    if (token.type === 'code') {
      flushHtml();
      const codeToken = token as Tokens.Code;
      const langMeta = resolveCodeLanguage(codeToken.lang);
      const raw = codeToken.text.replace(/\r\n/g, '\n');
      const lines = highlightPluginCodeLines(raw, langMeta.lang);
      blocks.push({
        kind: 'code',
        id: `${idPrefix}-code-${blocks.length + 1}`,
        lang: langMeta.lang,
        langLabel: langMeta.label,
        raw,
        lines,
        lineCount: lines.length,
      });
      continue;
    }

    if (token.type === 'table') {
      flushHtml();
      const html = renderTokensToSafeHtml([token]).trim();
      if (html) {
        blocks.push({
          kind: 'table',
          id: `${idPrefix}-table-${blocks.length + 1}`,
          html,
        });
      }
      continue;
    }

    htmlBuffer.push(token);
  }

  flushHtml();
  return blocks;
}

function estimateReadingMinutes(source: string): number {
  const cleaned = source.replace(/```[\s\S]*?```/g, (block) => block.slice(0, 120));
  const cjkCount = (cleaned.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latinWords = (cleaned.match(/[A-Za-z0-9_./-]+/g) ?? []).length;
  return Math.max(1, Math.ceil((cjkCount + latinWords) / 320));
}

export function parsePluginDoc(input: DocPageInput): DocPage {
  const lines = input.source.trim().split(/\r?\n/);
  const title = lines.shift()?.replace(/^#\s+/, '').trim() || input.label;
  const sections: DocSection[] = [];
  const introLines: string[] = [];
  let currentTitle = '';
  let currentBody: string[] = [];

  const flushSection = () => {
    if (!currentTitle) return;
    const markdown = currentBody.join('\n').trim();
    const index = sections.length + 1;
    const sectionId = `${input.id}-${index}`;
    sections.push({
      id: sectionId,
      index,
      title: currentTitle,
      markdown,
      blocks: parseMarkdownBlocks(markdown, sectionId),
    });
  };

  for (const line of lines) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) {
      flushSection();
      currentTitle = heading[1].trim();
      currentBody = [];
    } else if (currentTitle) {
      currentBody.push(line);
    } else {
      introLines.push(line);
    }
  }
  flushSection();

  const intro = introLines.join('\n').trim();
  return {
    id: input.id,
    label: input.label,
    badge: input.badge,
    description: input.description,
    title,
    intro,
    introBlocks: parseMarkdownBlocks(intro, `${input.id}-intro`),
    sections,
    readingMinutes: estimateReadingMinutes(input.source),
  };
}

function stripMarkdownSyntax(value: string): string {
  return value
    .replace(/```[a-zA-Z0-9_-]*\n?/g, ' ')
    .replace(/```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^>\s*/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSearchSnippet(rawText: string, normalizedQuery: string): string {
  const plain = stripMarkdownSyntax(rawText);
  if (!plain) return '';
  const lower = plain.toLocaleLowerCase();
  const hitIndex = lower.indexOf(normalizedQuery);
  if (hitIndex === -1) {
    return plain.length > 78 ? `${plain.slice(0, 78)}…` : plain;
  }
  const start = Math.max(0, hitIndex - 22);
  const end = Math.min(plain.length, hitIndex + normalizedQuery.length + 48);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < plain.length ? '…' : '';
  return `${prefix}${plain.slice(start, end)}${suffix}`;
}

export function searchPluginDocs(docs: DocPage[], rawQuery: string): DocSearchHit[] {
  const normalized = rawQuery.trim().toLocaleLowerCase();
  if (!normalized) return [];

  const hits: DocSearchHit[] = [];

  for (const doc of docs) {
    let matchedSection = false;
    for (const section of doc.sections) {
      const haystack = `${section.title}\n${section.markdown}`.toLocaleLowerCase();
      if (haystack.includes(normalized)) {
        matchedSection = true;
        hits.push({
          key: section.id,
          doc,
          section,
          title: section.title,
          snippet: buildSearchSnippet(section.markdown, normalized),
        });
      }
    }

    const overviewHaystack = `${doc.label}\n${doc.title}\n${doc.description}\n${doc.intro}`.toLocaleLowerCase();
    if (overviewHaystack.includes(normalized) && (!matchedSection || doc.sections.length === 0)) {
      hits.push({
        key: `${doc.id}-overview`,
        doc,
        title: doc.title,
        snippet: buildSearchSnippet(doc.intro || doc.description, normalized),
      });
    }
  }

  return hits;
}

export function buildDocMarkdownExport(doc: DocPage): string {
  const parts = [`# ${doc.title}`];
  if (doc.intro) parts.push(doc.intro);
  for (const section of doc.sections) {
    parts.push(`## ${section.title}\n\n${section.markdown}`);
  }
  return parts.join('\n\n');
}
