import type { KnowledgeEditorHostApi } from './contracts.js';

export type KnowledgeEditorSessionState = 'clean' | 'dirty' | 'saving' | 'conflict' | 'closing' | 'closed';
export interface KnowledgeEditorCloseResult {
  allowed: boolean;
  state: KnowledgeEditorSessionState;
}
export type KnowledgeEditorSessionApi = Omit<KnowledgeEditorHostApi, 'forSession'>;
