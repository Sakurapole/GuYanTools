import type { CreateKnowledgePagePayload, KnowledgePageType } from '@/contracts/knowledge';
import {
  blockDocumentV2ToMarkdown,
  blockDocumentV2ToPlainText,
  markdownToBlockDocumentV2,
  type KnowledgeBlockDocumentV2,
} from '../../../utils/knowledge_blocks_v2';
import {
  createKnowledgeTldrawDocumentFromMarkdown,
  deriveKnowledgeCanvasText,
  type KnowledgeTldrawDocument,
} from '../tldraw/knowledge_tldraw_codec';
import { createBlockSavePayload, createCanvasSavePayload } from './knowledge_document_codec';

export interface KnowledgeConversionResult {
  pageType: KnowledgePageType;
  title: string;
  warning: string;
  payload: Pick<
    CreateKnowledgePagePayload,
    'pageType' | 'contentMarkdown' | 'contentJson' | 'contentText' | 'propertiesJson'
  >;
}

export function createMarkdownToBlockConversion(input: {
  title: string;
  markdown: string;
  sourcePageId?: string;
}): KnowledgeConversionResult {
  const document = markdownToBlockDocumentV2(input.markdown, input.title);
  return {
    pageType: 'block',
    title: `${input.title} - 块副本`,
    warning: 'Markdown 转块页面可能有损，原页面会保留并创建副本。',
    payload: {
      pageType: 'block',
      ...createBlockSavePayload(
        document,
        conversionProperties('markdown', 'block', input.sourcePageId, true, input.title)
      ),
    },
  };
}

export function createBlockToMarkdownConversion(input: {
  title: string;
  document: KnowledgeBlockDocumentV2;
  sourcePageId?: string;
}): KnowledgeConversionResult {
  const markdown = withProvenance(input.title, blockDocumentV2ToMarkdown(input.document));
  return {
    pageType: 'markdown',
    title: `${input.title} - Markdown 副本`,
    warning: '将创建 Markdown 副本，原块页面不会被覆盖。',
    payload: {
      pageType: 'markdown',
      contentMarkdown: markdown,
      contentText: [input.title, blockDocumentV2ToPlainText(input.document)]
        .filter(Boolean)
        .join('\n'),
      propertiesJson: conversionProperties(
        'block',
        'markdown',
        input.sourcePageId,
        true,
        input.title
      ),
    },
  };
}

export function createCanvasToMarkdownConversion(input: {
  title: string;
  document: KnowledgeTldrawDocument;
  sourcePageId?: string;
}): KnowledgeConversionResult {
  const derived = deriveKnowledgeCanvasText(input.document);
  const markdown = withProvenance(input.title, derived.markdown);
  return {
    pageType: 'markdown',
    title: `${input.title} - 画布摘要`,
    warning: '画布只能转换为空间内容摘要，布局不会无损保留。',
    payload: {
      pageType: 'markdown',
      contentMarkdown: markdown,
      contentText: [input.title, derived.text]
        .filter(Boolean)
        .join('\n'),
      propertiesJson: conversionProperties(
        'canvas',
        'markdown',
        input.sourcePageId,
        true,
        input.title
      ),
    },
  };
}

export function createMarkdownToCanvasConversion(input: {
  title: string;
  markdown: string;
  sourcePageId?: string;
}): KnowledgeConversionResult {
  const document = createKnowledgeTldrawDocumentFromMarkdown(input.markdown, input.title);
  return {
    pageType: 'canvas',
    title: `${input.title} - 画布副本`,
    warning: 'Markdown 会转换为画布卡片摘要，复杂格式可能有损。',
    payload: {
      pageType: 'canvas',
      ...createCanvasSavePayload(
        document,
        conversionProperties('markdown', 'canvas', input.sourcePageId, true, input.title)
      ),
    },
  };
}

export function createBlockToCanvasConversion(input: {
  title: string;
  document: KnowledgeBlockDocumentV2;
  sourcePageId?: string;
}): KnowledgeConversionResult {
  const document = createKnowledgeTldrawDocumentFromMarkdown(
    blockDocumentV2ToMarkdown(input.document),
    input.title
  );
  return {
    pageType: 'canvas',
    title: `${input.title} - 画布副本`,
    warning: '块页面会转换为画布卡片摘要，嵌套和富文本不会无损保留。',
    payload: {
      pageType: 'canvas',
      ...createCanvasSavePayload(
        document,
        conversionProperties('block', 'canvas', input.sourcePageId, true, input.title)
      ),
    },
  };
}

export function createCanvasSummaryPayload(document: KnowledgeTldrawDocument) {
  const derived = deriveKnowledgeCanvasText(document);
  return {
    contentMarkdown: derived.markdown,
    contentText: derived.text,
  };
}

function withProvenance(sourceTitle: string, markdown: string) {
  const date = new Date().toISOString().slice(0, 10);
  return ['> [!INFO]', `> Converted from [[${sourceTitle}]] on ${date}.`, '', markdown].join('\n');
}

function conversionProperties(
  sourceType: KnowledgePageType | 'markdown' | 'block' | 'canvas',
  targetType: KnowledgePageType | 'markdown' | 'block' | 'canvas',
  sourcePageId: string | undefined,
  lossy: boolean,
  sourceTitle: string
) {
  return JSON.stringify({
    conversion: {
      sourceType,
      targetType,
      sourcePageId,
      sourceTitle,
      lossy,
      convertedAt: new Date().toISOString(),
    },
  });
}
