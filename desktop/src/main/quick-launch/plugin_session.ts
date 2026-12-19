import { randomUUID } from 'node:crypto';
import {
  isCommandAllowed,
  matchesQuickLaunchRule,
  validateCommandPayload,
  validateQuickLaunchResults,
  type PluginQuickLaunchInput,
  type PluginQuickLaunchContribution,
  type PluginQuickLaunchAction,
} from '@guyantools/plugin-sdk';
import type {
  QuickLaunchAction,
  QuickLaunchFeedback,
  QuickLaunchResult,
} from '@/contracts/quick_launch';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { pluginHost } from '@/main/plugin-host';

interface Binding {
  pluginId: string;
  entry: PluginQuickLaunchContribution;
  input: PluginQuickLaunchInput;
}
type Selection = Binding & { action?: PluginQuickLaunchAction };
type Live = Binding & { token: string; args?: Record<string, unknown> };

export function publicCommands(plugin: InstalledPluginRecord) {
  if (
    !plugin.enabled ||
    plugin.status !== 'enabled' ||
    !plugin.approvedPermissions.includes('commands.execute')
  )
    return [];
  return (plugin.manifest.contributes.commands ?? []).filter((command) =>
    isCommandAllowed(command, 'quick-launch')
  );
}

function resolveBinding({ pluginId, entry, input }: Binding) {
  const plugin = pluginHost.listPlugins().find((p) => p.manifest.id === pluginId);
  const current = plugin?.manifest.contributes.quickLaunch?.find((e) => e.id === entry.id);
  if (
    !plugin ||
    !current ||
    current.commandId !== entry.commandId ||
    current.dynamic !== entry.dynamic ||
    !publicCommands(plugin).some((c) => c.id === entry.commandId) ||
    !matchesQuickLaunchRule(current.match, input)
  ) {
    throw new Error('插件或输入已失效，请重新选择');
  }
  return plugin;
}

export function textInput(query: string): PluginQuickLaunchInput {
  return { type: /^https?:\/\//i.test(query) ? 'url' : 'text', text: query };
}

function output(value: unknown): QuickLaunchFeedback {
  if (value == null) return { output: '已执行' };
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return { output: text?.length > 8192 ? text.slice(0, 8192) + '…' : text || '已执行' };
}

/** One launcher window. Tokens and inputs never go to disk and expire on query change. */
export class PluginLaunchSession {
  private selections = new Map<string, Selection>();
  private live?: Live;
  private controller = new AbortController();
  private pending = 0;

  resetConsent() {
    this.live = undefined;
    this.selections.clear();
  }

  begin(liveToken?: string) {
    this.controller.abort();
    this.controller = new AbortController();
    if (!liveToken || this.live?.token !== liveToken) this.resetConsent();
    else this.selections.clear();
    return this.controller.signal;
  }

  private bind(selection: Selection): QuickLaunchAction {
    const token = randomUUID();
    this.selections.set(token, selection);
    return { type: 'plugin-selection', token };
  }

  offers(input: PluginQuickLaunchInput, limit: number): QuickLaunchResult[] {
    const results: QuickLaunchResult[] = [];
    for (const plugin of pluginHost.listPlugins()) {
      const { id: pluginId, displayName, contributes } = plugin.manifest;
      const commands = publicCommands(plugin);
      for (const entry of contributes.quickLaunch ?? []) {
        const command = commands.find((c) => c.id === entry.commandId);
        if (!command || !matchesQuickLaunchRule(entry.match, input)) continue;
        const keyword =
          'text' in input &&
          entry.keywords?.some((k) => input.text.toLowerCase().startsWith(k.toLowerCase()));
        const label = entry.dynamic && 'text' in input ? '开启实时输入' : '发送所选输入';
        results.push({
          id: 'plugin-input:' + pluginId + ':' + entry.id,
          providerId: 'plugin',
          title: entry.title,
          subtitle: [displayName, label, entry.subtitle].filter(Boolean).join(' · '),
          confirmation:
            pluginId +
            ' 将收到' +
            ('text' in input
              ? entry.dynamic
                ? '当前输入和之后每次匹配的输入，按 Esc 停止。'
                : '当前输入。'
              : {
                  file: '文件名和大小。',
                  directory: '目录名。',
                  image: '所选图片的原始内容和名称。',
                  window: '窗口标题。',
                }[input.type]),
          glyph: entry.icon,
          keywords: entry.keywords,
          score: keyword ? 260 : 160,
          arguments: command.arguments?.filter((arg) => arg.name !== 'input'),
          primaryLabel: label,
          action: this.bind({ pluginId, entry, input }),
        });
        if (results.length >= limit) return results;
      }
    }
    return results;
  }

  private async invoke(pluginId: string, commandId: string, payload: unknown, timeoutMs: number) {
    const { signal } = this.controller;
    if (this.pending >= 3) throw new Error('插件仍在处理请求，请稍后重试');
    this.pending++;
    const task = pluginHost
      .executePluginCommand(pluginId, commandId, payload, { signal, timeoutMs })
      .finally(() => this.pending--);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void;
    try {
      const response = await Promise.race([
        task,
        new Promise<never>((_, reject) => {
          cancel = () => reject(new Error('查询已取消'));
          signal.addEventListener('abort', cancel, { once: true });
          timer = setTimeout(() => reject(new Error('插件查询超时')), timeoutMs);
        }),
      ]);
      if (signal.aborted || !response.accepted) throw new Error('插件调用失败');
      return response.result;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel!);
    }
  }

  async query(token: string, query: string, limit: number): Promise<QuickLaunchResult[]> {
    const live = this.live;
    if (!live || live.token !== token) throw new Error('实时输入已结束');
    const input = 'text' in live.input ? textInput(query) : live.input;
    if (!matchesQuickLaunchRule(live.entry.match, input)) return [];
    const binding = { ...live, input };
    resolveBinding(binding);
    const { signal } = this.controller;
    const raw = await this.invoke(
      live.pluginId,
      live.entry.commandId,
      { ...live.args, input },
      2500
    );
    if (signal.aborted) return [];
    const plugin = resolveBinding(binding);
    validateQuickLaunchResults(raw);
    const commands = publicCommands(plugin);
    const results: QuickLaunchResult[] = [];
    for (const row of raw.slice(0, limit)) {
      const actions = row.actions
        .filter((action) => {
          if (action.type === 'page')
            return plugin.manifest.contributes.pages?.some((page) => page.id === action.pageId);
          if (action.type === 'command') return commands.some((c) => c.id === action.commandId);
          return true;
        })
        .map((action) => ({ label: action.label, action: this.bind({ ...binding, action }) }));
      if (!actions.length) continue;
      results.push({
        id: 'plugin-live:' + live.pluginId + ':' + row.id,
        providerId: 'plugin',
        title: row.title,
        subtitle: row.subtitle,
        detail: row.preview,
        glyph: row.icon,
        score: 100 - results.length,
        action: actions[0].action,
        primaryLabel: actions[0].label,
        extraActions: actions.slice(1),
      });
    }
    return results;
  }

  async select(
    token: string,
    args?: Record<string, unknown>
  ): Promise<
    QuickLaunchFeedback | Extract<QuickLaunchAction, { type: 'copy-text' | 'open-plugin-page' }>
  > {
    const selection = this.selections.get(token);
    if (!selection) throw new Error('搜索结果已过期');
    const plugin = resolveBinding(selection);
    const { action, pluginId, entry, input } = selection;
    if (action?.type === 'copy') return { type: 'copy-text', text: action.text };
    if (action?.type === 'page') {
      const page = pluginHost
        .listPages()
        .find((p) => p.pluginId === pluginId && p.pageId === action.pageId);
      if (!page) throw new Error('插件页面不可用');
      return { type: 'open-plugin-page', pluginId, pageId: page.pageId, routePath: page.routePath };
    }
    const commandId = action?.commandId ?? entry.commandId;
    const command = publicCommands(plugin).find((c) => c.id === commandId);
    if (!command) throw new Error('插件命令不可用');
    const payload = action ? action.payload : { ...args, input };
    validateCommandPayload(command, payload);
    if (!action && entry.dynamic) {
      const token = randomUUID();
      this.live = { ...selection, token, args };
      return { live: { token, label: plugin.manifest.displayName + ' · ' + entry.title } };
    }
    return this.run(pluginId, commandId, payload);
  }

  async run(pluginId: string, commandId: string, payload: unknown) {
    return output(await this.invoke(pluginId, commandId, payload, 30000));
  }
}
