import type {
  KnowledgeBlockDocument,
  UpdateKnowledgePagePayload,
} from '@/contracts/knowledge';
import type { KnowledgeBlockDocumentV2 } from '../../../utils/knowledge_blocks_v2';
import {
  deriveKnowledgeCanvasText,
  serializeKnowledgeTldrawDocument,
  type KnowledgeTldrawDocument,
} from '../tldraw/knowledge_tldraw_codec';
import {
  blockDocumentV2ToMarkdown,
  blockDocumentV2ToPlainText,
  normalizeBlockDocumentV2,
  serializeBlockDocumentV2,
} from '../../../utils/knowledge_blocks_v2';

const defaultBlockProperties = {
  editor: 'guyantools-block-editor',
  schema: 'guyantools.block-page',
  schemaVersion: 1,
};

const defaultCanvasProperties = {
  editor: 'guyantools-canvas-editor',
  schema: 'guyantools.canvas-page',
  schemaVersion: 1,
};

export function createMarkdownSavePayload(markdown: string): UpdateKnowledgePagePayload {
  return {
    contentMarkdown: markdown,
    contentText: markdown,
  };
}

export function createBlockSavePayload(
  document: KnowledgeBlockDocument | KnowledgeBlockDocumentV2,
  existingPropertiesJson?: string
): UpdateKnowledgePagePayload {
  const normalized = normalizeBlockDocumentV2(document);

  return {
    contentJson: serializeBlockDocumentV2(normalized),
    contentText: blockDocumentV2ToPlainText(normalized),
    contentMarkdown: blockDocumentV2ToMarkdown(normalized),
    propertiesJson: existingPropertiesJson || JSON.stringify(defaultBlockProperties),
  };
}

export function createCanvasSavePayload(
  document: KnowledgeTldrawDocument,
  existingPropertiesJson?: string
): UpdateKnowledgePagePayload {
  const derived = deriveKnowledgeCanvasText(document);
  return {
    contentJson: serializeKnowledgeTldrawDocument(document),
    contentText: derived.text,
    contentMarkdown: derived.markdown,
    propertiesJson: existingPropertiesJson || JSON.stringify(defaultCanvasProperties),
  };
}
