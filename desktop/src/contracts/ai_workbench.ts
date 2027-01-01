/** Desktop workbench wire format. Keys are write-only and never part of a snapshot. */
export type AiProtocol = 'openai' | 'gemini' | 'chat' | 'images';
export type AiCapability = 'chat' | 'vision' | 'image' | 'edit';
export type AiCredential = 'none' | 'saved' | 'session';
export type AiAgent = 'general' | 'visual' | 'writing' | 'coding';

export interface AiModel {
  id: string;
  name: string;
  capabilities: AiCapability[];
  enabled: boolean;
}
export interface AiProvider {
  id: string;
  name: string;
  baseUrl: string;
  protocol: AiProtocol;
  models: AiModel[];
  enabled: boolean;
  credential: AiCredential;
}
export interface AiProviderEdit extends Omit<AiProvider, 'credential'> {
  /** Unspecified keeps an existing key only at its exact original endpoint. null removes it. */
  key?: string | null;
}
export interface AiModelRef {
  providerId: string;
  modelId: string;
}
export interface AiTopic {
  id: string;
  title: string;
  agent: AiAgent;
  pinned: boolean;
  draft: string;
  attachments: string[];
  model?: AiModelRef;
  updatedAt: number;
}
export interface AiAsset {
  id: string;
  name: string;
  mime: string;
  width: number;
  height: number;
  size: number;
  createdAt: number;
}
export type AiStatus = 'running' | 'done' | 'stopped' | 'failed' | 'interrupted';
export interface AiUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}
export interface AiMessage {
  id: string;
  topicId: string;
  role: 'user' | 'assistant';
  text: string;
  attachments: string[];
  model: AiModelRef;
  providerName: string;
  serviceUrl: string;
  modelName: string;
  agent: AiAgent;
  status: AiStatus;
  error?: string;
  usage?: AiUsage;
  createdAt: number;
  liked?: boolean;
}
export interface AiImageDraft {
  topicId?: string;
  model?: AiModelRef;
  prompt: string;
  references: string[];
  format: string;
  quality: string;
}
export interface AiCreation extends AiImageDraft {
  id: string;
  model: AiModelRef;
  modelName: string;
  providerName: string;
  serviceUrl: string;
  assetId?: string;
  status: AiStatus;
  error?: string;
  usage?: AiUsage;
  createdAt: number;
}
export interface AiPreferences {
  id: 'workspace';
  topicId?: string;
  studio: AiImageDraft;
  activeCreationId?: string;
}
export interface AiSnapshot {
  revision: number;
  providers: AiProvider[];
  topics: AiTopic[];
  messages: AiMessage[];
  assets: AiAsset[];
  creations: AiCreation[];
  preferences: AiPreferences;
}
export type AiEvent =
  | { kind: 'delta'; revision: number; id: string; text: string }
  | {
      kind: 'change';
      revision: number;
      messages?: AiMessage[];
      creation?: AiCreation;
      asset?: AiAsset;
      topic?: AiTopic;
    };
export interface AiPost {
  topic: AiTopic;
  model: AiModelRef;
  /** Re-run the last reply without adding a duplicate user turn. */
  retry?: string;
}
export interface AiUpload {
  name: string;
  bytes: Uint8Array;
}
export interface AiProbeResult {
  models: AiModel[];
  elapsedMs: number;
}
export interface AiWorkbenchApi {
  open(): Promise<AiSnapshot>;
  saveProviders(providers: AiProviderEdit[]): Promise<AiProvider[]>;
  probe(provider: AiProviderEdit): Promise<AiProbeResult>;
  saveTopic(topic: AiTopic): Promise<void>;
  removeTopic(id: string): Promise<string[]>;
  removeCreation(id: string): Promise<string[]>;
  savePreferences(preferences: AiPreferences): Promise<void>;
  like(id: string, liked: boolean): Promise<void>;
  send(post: AiPost): Promise<string>;
  generate(draft: AiImageDraft): Promise<string>;
  stop(id: string): Promise<void>;
  importImage(input: AiUpload): Promise<AiAsset>;
  readImage(id: string, thumbnail: boolean): Promise<string>;
  exportImage(id: string): Promise<boolean>;
  onEvent(callback: (event: AiEvent) => void): () => void;
}
export const AI_WORKBENCH_CHANNELS = {
  open: 'ai-workbench:open',
  saveProviders: 'ai-workbench:save-providers',
  probe: 'ai-workbench:probe',
  saveTopic: 'ai-workbench:save-topic',
  removeTopic: 'ai-workbench:remove-topic',
  removeCreation: 'ai-workbench:remove-creation',
  savePreferences: 'ai-workbench:save-preferences',
  like: 'ai-workbench:like',
  send: 'ai-workbench:send',
  generate: 'ai-workbench:generate',
  stop: 'ai-workbench:stop',
  importImage: 'ai-workbench:import-image',
  readImage: 'ai-workbench:read-image',
  exportImage: 'ai-workbench:export-image',
  onEvent: 'ai-workbench:event',
} as const satisfies Record<keyof AiWorkbenchApi, string>;
export const AI_MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const AI_MAX_REFERENCES = 3;
export const AI_TEXT_LIMIT = 64000;
export const AI_PROMPT_LIMIT = 16000;
export const AI_AGENTS: Record<AiAgent, string> = {
  general: '通用助手',
  visual: '视觉策划',
  writing: '写作助手',
  coding: '编程助手',
};
export const AI_PROTOCOLS: Record<AiProtocol, string> = {
  openai: 'OpenAI 原生',
  gemini: 'Gemini 原生',
  chat: 'OpenAI Chat 兼容',
  images: 'OpenAI Images 兼容',
};
