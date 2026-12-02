import type { JSONContent } from '@tiptap/core';

export const KNOWLEDGE_RICH_TEXT_PLACEHOLDER = '双击或在右侧栏开始编辑';

export function createKnowledgeRichTextDocument(text = ''): string {
  return JSON.stringify({
    type: 'doc',
    content: [
      text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' },
    ],
  });
}

export function normalizeKnowledgeRichTextDocument(value?: string | null): string {
  if (!value?.trim()) return createKnowledgeRichTextDocument();
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === 'object' && (parsed as { type?: unknown }).type === 'doc') {
      return JSON.stringify(parsed);
    }
  } catch {
    // Invalid content falls back to a valid empty document.
  }
  return createKnowledgeRichTextDocument(value);
}

export function parseKnowledgeRichTextDocument(value?: string | null): JSONContent {
  return JSON.parse(normalizeKnowledgeRichTextDocument(value)) as JSONContent;
}

export function readKnowledgeRichTextText(value?: string | null): string {
  try {
    const parsed = JSON.parse(normalizeKnowledgeRichTextDocument(value)) as JSONContent;
    return collectText(parsed).replace(/\s+/gu, ' ').trim();
  } catch {
    return '';
  }
}

function collectText(node: JSONContent): string {
  return [
    typeof node.text === 'string' ? node.text : '',
    ...(node.content ?? []).map((child) => collectText(child)),
  ].join(' ');
}
