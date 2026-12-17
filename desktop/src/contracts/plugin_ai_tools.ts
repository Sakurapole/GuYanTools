import type { PluginAiToolContribution, PluginCommandArgument } from '@guyantools/plugin-sdk';

export interface PluginAiChatScope {
  conversationId: string;
  providerId: string;
  modelId: string;
}
export interface PluginAiToolRef {
  pluginId: string;
  toolId: string;
}
export interface PluginAiToolSummary extends PluginAiToolContribution {
  pluginId: string;
  pluginName: string;
  approved: boolean;
  selected: boolean;
  arguments: PluginCommandArgument[];
  output: 'number' | 'integer' | 'boolean' | 'status';
}
export interface PluginAiToolsApi {
  list: (pluginId?: string, scope?: PluginAiChatScope) => Promise<PluginAiToolSummary[]>;
  setApproval: (pluginId: string, toolId: string, approved: boolean) => Promise<void>;
  setChatTools: (scope: PluginAiChatScope, tools: PluginAiToolRef[]) => Promise<void>;
}
