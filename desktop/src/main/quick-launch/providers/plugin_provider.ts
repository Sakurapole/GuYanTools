import { publicCommands, PluginLaunchSession } from '../plugin_session';
import { pluginHost } from '@/main/plugin-host';
import type { QuickLaunchAction, QuickLaunchResult } from '@/contracts/quick_launch';
import { compactSnippet, scoreQuickLaunchFields } from '../matcher';
import type { QuickLaunchProvider, QuickLaunchProviderContext } from '../types';

export async function executeQuickLaunchPluginCommand(
  action: Extract<QuickLaunchAction, { type: 'execute-plugin-command' }>,
  session = new PluginLaunchSession()
) {
  const plugin = pluginHost.listPlugins().find((record) => record.manifest.id === action.pluginId);
  if (!plugin || !publicCommands(plugin).some((command) => command.id === action.commandId)) {
    throw new Error('插件或命令当前不可用。');
  }
  return session.run(action.pluginId, action.commandId, action.payload);
}

export const pluginProvider: QuickLaunchProvider = {
  id: 'plugin',
  async search(context: QuickLaunchProviderContext): Promise<QuickLaunchResult[]> {
    const pages = pluginHost.listPages();
    const plugins = pluginHost.listPlugins();
    const results: QuickLaunchResult[] = [];

    for (const page of pages) {
      const match = scoreQuickLaunchFields(
        context.query,
        { value: page.title, weight: 72 },
        { value: page.description ?? '', weight: 32 },
        [
          { value: page.pluginId, weight: 24 },
          { value: page.routePath, weight: 26 },
        ]
      );
      if (!match) {
        continue;
      }

      results.push({
        id: `plugin-page:${page.pluginId}:${page.pageId}`,
        providerId: 'plugin',
        title: page.title,
        subtitle: compactSnippet(page.description || `插件页面 ${page.pluginId}`),
        keywords: [page.pluginId, page.routePath],
        score: match.score,
        highlights: {
          title: match.titleHighlights,
          subtitle: match.subtitleHighlights,
        },
        action: {
          type: 'open-plugin-page',
          pluginId: page.pluginId,
          pageId: page.pageId,
          routePath: page.routePath,
        },
      });
    }

    for (const window of pluginHost.listPluginWindows()) {
      const match = scoreQuickLaunchFields(
        context.query,
        { value: window.contribution.title, weight: 72 },
        { value: window.pluginName + ' · 独立窗口', weight: 32 },
        [
          { value: window.pluginId, weight: 24 },
          { value: window.contribution.id, weight: 26 },
        ]
      );
      if (!match) continue;
      results.push({
        id: 'plugin-window:' + window.pluginId + ':' + window.contribution.id,
        providerId: 'plugin',
        title: window.contribution.title,
        subtitle: compactSnippet(window.pluginName + ' · 独立窗口'),
        keywords: [window.pluginId, window.contribution.id, '独立窗口'],
        score: match.score,
        highlights: { title: match.titleHighlights, subtitle: match.subtitleHighlights },
        action: {
          type: 'open-plugin-window',
          pluginId: window.pluginId,
          windowId: window.contribution.id,
        },
      });
    }

    for (const plugin of plugins) {
      for (const command of publicCommands(plugin)) {
        const keywords = command.keywords ?? [];
        const match = scoreQuickLaunchFields(
          context.query,
          { value: command.title, weight: 68 },
          { value: command.description ?? plugin.manifest.displayName, weight: 28 },
          [
            ...keywords.map((value) => ({ value, weight: 32 })),
            { value: command.id, weight: 26 },
            { value: plugin.manifest.id, weight: 22 },
          ]
        );
        if (!match) {
          continue;
        }

        results.push({
          id: `plugin-command:${plugin.manifest.id}:${command.id}`,
          providerId: 'plugin',
          title: command.title,
          arguments: command.arguments,
          subtitle: compactSnippet(command.description || plugin.manifest.displayName),
          keywords: [command.id, plugin.manifest.id, ...keywords],
          score: match.score,
          highlights: {
            title: match.titleHighlights,
            subtitle: match.subtitleHighlights,
          },
          action: {
            type: 'execute-plugin-command',
            pluginId: plugin.manifest.id,
            commandId: command.id,
          },
        });
      }
    }

    return results.slice(0, context.limit);
  },
};
