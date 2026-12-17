import { createHash } from 'node:crypto';
import { jsonSchema, tool, type ToolSet } from 'ai';
import {
  validateAiToolContributions,
  validateCommandPayload,
  validateCommandResult,
  type PluginAiToolContribution,
  type PluginCommandContribution,
} from '@guyantools/plugin-sdk';
import type {
  PluginAiChatScope,
  PluginAiToolRef,
  PluginAiToolSummary,
} from '@/contracts/plugin_ai_tools';
import type { PluginAuditEvent } from './audit_store';
import { PluginApiError } from './plugin_api_error';

interface ProviderPlugin {
  enabled: boolean;
  status: string;
  packageSha256?: string;
  approvedPermissions: readonly string[];
  manifest: {
    id: string;
    displayName: string;
    version: string;
    permissions: readonly string[];
    contributes: {
      commands?: readonly PluginCommandContribution[];
      aiTools?: readonly PluginAiToolContribution[];
    };
  };
}
type Args = Record<string, string | number | boolean>;
export interface PluginAiToolConfirmation extends PluginAiToolRef {
  title: string;
  effect: 'read' | 'action';
  args: Args;
  scope: PluginAiChatScope;
}
export interface PluginAiToolBridgeOptions {
  listPlugins: () => readonly ProviderPlugin[];
  getWorkspaceKey: () => string;
  invoke: (
    pluginId: string,
    commandId: string,
    payload: Args,
    signal: AbortSignal
  ) => Promise<{ accepted: boolean; result?: unknown }>;
  audit: (event: PluginAuditEvent) => void;
  confirmAction?: (request: PluginAiToolConfirmation) => Promise<boolean>;
}
interface Binding {
  pluginId: string;
  pluginName: string;
  declaration: PluginAiToolContribution;
  command: PluginCommandContribution;
  identity: string;
}
interface Grant {
  binding: Binding;
  controller: AbortController;
}
interface Selection {
  grant: Grant;
  controller: AbortController;
}

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_AI_TOOL_DENIED');
}
function scopeKey(scope: PluginAiChatScope) {
  requireValid(
    scope &&
      [scope.conversationId, scope.providerId, scope.modelId].every(
        (value) =>
          typeof value === 'string' &&
          value.trim() &&
          value.length <= 256 &&
          !/[\p{Cc}]/u.test(value)
      )
  );
  return JSON.stringify([scope.conversationId, scope.providerId, scope.modelId]);
}
function key(pluginId: string, toolId: string) {
  return JSON.stringify([pluginId, toolId]);
}

async function confirmWithUser(request: PluginAiToolConfirmation) {
  const { dialog } = await import('electron');
  const decision = await dialog.showMessageBox({
    type: 'question',
    title: 'AI 插件工具',
    message: '允许本次调用「' + request.title + '」？',
    detail: [
      request.pluginId + ' / ' + request.toolId,
      request.scope.providerId + ' / ' + request.scope.modelId,
      '传给插件的参数',
      JSON.stringify(request.args, null, 2),
    ].join(String.fromCharCode(10)),
    buttons: ['取消', '仅允许本次'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return decision.response === 1;
}

function providerSchema(command: PluginCommandContribution) {
  const args = command.arguments ?? [];
  return jsonSchema<Args>({
    type: 'object',
    additionalProperties: false,
    required: args.filter((a) => a.required).map((a) => a.name),
    properties: Object.fromEntries(
      args.map((a) => [
        a.name,
        {
          type: a.type,
          ...(a.type === 'string'
            ? { minLength: a.minLength, maxLength: Math.min(a.maxLength ?? 256, 256) }
            : { minimum: a.min, maximum: a.max }),
        },
      ])
    ),
  });
}

function checkedInput(command: PluginCommandContribution, input: unknown): Args {
  requireValid(
    input &&
      typeof input === 'object' &&
      !Array.isArray(input) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(input))
  );
  const args: Args = {};
  for (const name of Object.keys(input)) {
    requireValid(command.arguments?.some((a) => a.name === name));
    const value: unknown = Object.getOwnPropertyDescriptor(input, name)?.value;
    requireValid(
      typeof value === 'boolean' ||
        typeof value === 'number' ||
        (typeof value === 'string' &&
          value.length <= 256 &&
          !/[\p{Cc}\u202a-\u202e\u2066-\u2069]|(?:https?|file):|bearer |password=|token=|-----BEGIN |[\x5c/]/iu.test(
            value
          ))
    );
    args[name] = value;
  }
  validateCommandPayload(command, args);
  return Object.freeze(args);
}

/** Grants live only for this workspace session. A separate selection binds them to one conversation and model. */
export class PluginAiToolBridge {
  private readonly grants = new Map<string, Grant>();
  private readonly chats = new Map<string, Map<string, Selection>>();
  private workspace?: string;
  constructor(private readonly options: PluginAiToolBridgeOptions) {}

  private record(binding: Binding, operation: string, allowed: boolean) {
    this.options.audit({
      pluginId: binding.pluginId,
      runtime: 'host',
      operation: 'ai.tool.' + operation + '.' + binding.declaration.id,
      result: allowed ? 'allowed' : 'denied',
    });
  }
  private bindings() {
    const workspace = this.options.getWorkspaceKey();
    if (workspace !== this.workspace) {
      this.clear();
      this.workspace = workspace;
    }
    const live = new Map<string, Binding>();
    if (workspace)
      for (const plugin of this.options.listPlugins()) {
        const { manifest } = plugin;
        if (
          !plugin.enabled ||
          plugin.status !== 'enabled' ||
          !plugin.approvedPermissions.includes('commands.execute')
        )
          continue;
        const { commands, aiTools } = manifest.contributes;
        if (!aiTools?.length) continue;
        try {
          validateAiToolContributions(aiTools, commands, manifest.permissions);
        } catch {
          continue;
        }
        for (const declaration of aiTools) {
          const command = commands?.find((c) => c.id === declaration.commandId);
          if (!command || !command.id.startsWith(manifest.id + '.')) continue;
          const identity = JSON.stringify([
            workspace,
            manifest.version,
            plugin.packageSha256,
            manifest.permissions,
            command,
            declaration,
          ]);
          live.set(key(manifest.id, declaration.id), {
            pluginId: manifest.id,
            pluginName: manifest.displayName,
            command,
            declaration,
            identity,
          });
        }
      }
    for (const [id, grant] of this.grants)
      if (live.get(id)?.identity !== grant.binding.identity) this.revoke(id);
    return live;
  }

  list(pluginId?: string, scope?: PluginAiChatScope): PluginAiToolSummary[] {
    const bindings = this.bindings();
    const selection = scope ? this.chats.get(scopeKey(scope)) : undefined;
    const result: PluginAiToolSummary[] = [];
    for (const [id, b] of bindings) {
      if (pluginId !== undefined && b.pluginId !== pluginId) continue;
      const { resultType } = b.command;
      result.push({
        ...b.declaration,
        pluginId: b.pluginId,
        pluginName: b.pluginName,
        approved: this.grants.has(id),
        selected: selection?.has(id) ?? false,
        arguments: b.command.arguments?.map((arg) => ({ ...arg })) ?? [],
        output:
          b.declaration.effect === 'read' &&
          (resultType === 'boolean' || resultType === 'number' || resultType === 'integer')
            ? resultType
            : 'status',
      });
    }
    return result;
  }

  setApproval(pluginId: string, toolId: string, approved: boolean): void {
    requireValid(typeof approved === 'boolean');
    const id = key(pluginId, toolId);
    if (!approved) {
      this.revoke(id);
      return;
    }
    const binding = this.bindings().get(id);
    requireValid(binding);
    if (this.grants.has(id)) return;
    this.record(binding, 'approve', true);
    this.grants.set(id, { binding, controller: new AbortController() });
  }

  setChatTools(scope: PluginAiChatScope, tools: PluginAiToolRef[]): void {
    const chat = scopeKey(scope);
    requireValid(Array.isArray(tools) && tools.length <= 16);
    this.bindings();
    const next = new Map<string, Selection>();
    for (const ref of tools) {
      requireValid(ref && typeof ref.pluginId === 'string' && typeof ref.toolId === 'string');
      const id = key(ref.pluginId, ref.toolId);
      const grant = this.grants.get(id);
      requireValid(grant && !next.has(id));
      next.set(id, { grant, controller: new AbortController() });
    }
    const previous = this.chats.get(chat);
    for (const [id, entry] of previous ?? []) {
      entry.controller.abort();
      if (!next.has(id)) this.record(entry.grant.binding, 'deselect', true);
    }
    for (const [id, entry] of next)
      if (!previous?.has(id)) this.record(entry.grant.binding, 'select', true);
    if (next.size) this.chats.set(chat, next);
    else this.chats.delete(chat);
  }

  private revoke(id: string) {
    const grant = this.grants.get(id);
    if (!grant) return;
    this.grants.delete(id);
    grant.controller.abort();
    for (const [chat, items] of this.chats) {
      items.delete(id);
      if (!items.size) this.chats.delete(chat);
    }
    this.record(grant.binding, 'revoke', true);
  }
  clearPlugin(pluginId: string) {
    for (const [id, grant] of this.grants) if (grant.binding.pluginId === pluginId) this.revoke(id);
  }
  clear() {
    for (const id of this.grants.keys()) this.revoke(id);
    this.chats.clear();
  }

  createChatTools(scope: PluginAiChatScope, signal: AbortSignal): ToolSet {
    const tools: ToolSet = {};
    if (!this.chats.size || signal.aborted) return tools;
    const chat = scopeKey(scope);
    this.bindings();
    for (const [id, selection] of this.chats.get(chat) ?? []) {
      const { binding } = selection.grant;
      const name = 'plugin_' + createHash('sha256').update(id).digest('hex').slice(0, 24);
      tools[name] = tool({
        description: binding.declaration.description,
        inputSchema: providerSchema(binding.command),
        execute: async (input, { abortSignal }) =>
          this.call(
            scope,
            id,
            selection,
            input,
            AbortSignal.any([
              signal,
              selection.controller.signal,
              selection.grant.controller.signal,
              ...(abortSignal ? [abortSignal] : []),
            ])
          ),
      });
    }
    return tools;
  }

  private async call(
    scope: PluginAiChatScope,
    id: string,
    selection: Selection,
    input: unknown,
    signal: AbortSignal
  ) {
    const { binding } = selection.grant;
    const { pluginId, command, declaration } = binding;
    const check = () => {
      this.bindings();
      requireValid(!signal.aborted && this.chats.get(scopeKey(scope))?.get(id) === selection);
    };
    try {
      check();
      const args = checkedInput(command, input);
      // Even a read command must obtain confirmation before receiving model-generated text.
      if (
        declaration.effect === 'action' ||
        Object.values(args).some((v) => typeof v === 'string')
      ) {
        requireValid(
          await (this.options.confirmAction ?? confirmWithUser)({
            pluginId,
            toolId: declaration.id,
            title: declaration.title,
            effect: declaration.effect,
            scope,
            args,
          })
        );
        check();
      }
      const response = await this.options.invoke(pluginId, command.id, args, signal);
      check();
      requireValid(response.accepted === true);
      validateCommandResult(command, response.result);
      this.record(binding, 'invoke', true);
      return declaration.effect === 'read' ? { ok: true, value: response.result } : { ok: true };
    } catch {
      this.record(binding, 'invoke', false);
      return { ok: false };
    }
  }
}
