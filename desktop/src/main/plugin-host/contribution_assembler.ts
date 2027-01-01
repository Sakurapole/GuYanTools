import {
  validateRemoteWidgetRuntime,
  validateCommandBindings,
  validateWidgetContributions,
  validateStartupAnimationContributions,
  validateDesktopWidgetContributions,
} from '@guyantools/plugin-sdk';
import path from 'node:path';
import type {
  InstalledPluginRecord,
  PluginBackgroundTaskContribution,
  PluginCommandContribution,
  PluginMenuContribution,
  PluginPageDescriptor,
  PluginShortcutContribution,
  PluginKnowledgeEditorDescriptor,
  PluginWindowContribution,
  PluginTrayContribution,
  PluginSplashAnimationDescriptor,
  PluginSplashAnimationSourceDescriptor,
} from '../../contracts/plugin_host';
import { getPluginPageRoutePath, isEmbeddedOnlyPluginPage } from '../../contracts/plugin_host';
import {
  browserContributionPermissions,
  type BrowserActionEntry,
  type BrowserContribution,
} from '@guyantools/plugin-sdk';

export interface QualifiedPluginContribution<T> {
  pluginId: string;
  contribution: T;
}

export class PluginContributionAssembler {
  private isEnabled(record: InstalledPluginRecord) {
    return record.enabled && record.status === 'enabled';
  }

  listPages(records: InstalledPluginRecord[]): PluginPageDescriptor[] {
    const pages: PluginPageDescriptor[] = [];

    for (const record of records) {
      if (!this.isEnabled(record)) continue;

      const contributions = record.manifest.contributes.pages ?? [];
      for (const page of contributions) {
        if (isEmbeddedOnlyPluginPage(record, page.id)) continue;
        pages.push({
          pluginId: record.manifest.id,
          pageId: page.id,
          title: page.title,
          routePath: page.routePath ?? getPluginPageRoutePath(record.manifest.id, page.id),
          openMode: page.openMode,
          icon: page.icon,
          description: page.description,
          trustLevel: record.manifest.trustLevel,
          showDevToolsButton: record.manifest.ui?.showDevToolsButton === true,
        });
      }
    }

    return pages.sort((a, b) => a.title.localeCompare(b.title));
  }

  listWidgets(records: InstalledPluginRecord[]) {
    return records.flatMap((record) => {
      const { manifest, approvedPermissions } = record;
      if (!this.isEnabled(record) || !approvedPermissions?.includes('ui.contribute')) return [];
      const { widgets, commands } = manifest.contributes;
      if (!Array.isArray(widgets)) return [];
      // Restored registry records may predate the current manifest validation policy.
      const ids = new Set(commands?.map((command) => command.id));
      try {
        validateWidgetContributions(
          widgets,
          ids,
          manifest.permissions,
          new Set(manifest.contributes.pages?.map((page) => page.id)),
          new Set(manifest.contributes.windows?.map((window) => window.id))
        );
        validateRemoteWidgetRuntime(manifest);
      } catch {
        return [];
      }
      const canRun = (id?: string) =>
        id === undefined || (approvedPermissions.includes('commands.execute') && ids.has(id));
      return widgets
        .filter(
          (widget) =>
            widget &&
            (widget.target ?? 'home') === 'home' &&
            canRun(widget.actionId) &&
            canRun(widget.dataCommandId) &&
            (widget.actions ?? []).every((action) => canRun(action.commandId))
        )
        .map((contribution) => ({
          pluginId: manifest.id,
          pluginName: manifest.displayName || manifest.name,
          contribution,
        }));
    });
  }

  listDesktopWidgets(records: InstalledPluginRecord[]) {
    return records.flatMap((record) => {
      const { manifest, approvedPermissions } = record;
      // The built-in engine hosts components. Only separate installations contribute them.
      if (record.installSource.type === 'builtin') return [];
      if (!this.isEnabled(record) || !approvedPermissions.includes('ui.contribute')) return [];
      try {
        validateDesktopWidgetContributions(
          manifest.contributes.desktopWidgets,
          manifest.permissions,
          manifest.nativeUi?.windows,
          manifest.id,
          manifest.contributes.commands
        );
      } catch {
        return [];
      }
      return (manifest.contributes.desktopWidgets ?? [])
        .filter((item) => {
          if (
            item.render === 'native' ||
            (item.render === 'card' && manifest.runtime === 'native-ui')
          )
            return (
              manifest.runtime === 'native-ui' &&
              manifest.trustLevel === 'trusted' &&
              (!(item.dataCommandId || item.actionId) ||
                approvedPermissions.includes('commands.execute')) &&
              approvedPermissions.includes('ui.native-window')
            );
          return (
            manifest.runtime === 'worker' &&
            manifest.trustLevel === 'sandboxed' &&
            manifest.workerRuntime === 'pooled' &&
            manifest.executionApiVersion === 1 &&
            (!(item.dataCommandId || item.actionId) ||
              approvedPermissions.includes('commands.execute'))
          );
        })
        .map((contribution) => ({
          pluginId: manifest.id,
          pluginName: manifest.displayName || manifest.name,
          contribution,
        }));
    });
  }

  listCommands(
    records: InstalledPluginRecord[]
  ): QualifiedPluginContribution<PluginCommandContribution>[] {
    return this.collect(records, (record) => record.manifest.contributes.commands ?? []);
  }

  listWindows(
    records: InstalledPluginRecord[]
  ): Array<QualifiedPluginContribution<PluginWindowContribution> & { pluginName: string }> {
    return records.flatMap((record) => {
      if (!this.isEnabled(record) || !record.approvedPermissions.includes('ui.contribute'))
        return [];
      return (record.manifest.contributes.windows ?? [])
        .filter((contribution) => {
          const page = record.manifest.contributes.pages?.find(
            (item) => item.id === contribution.pageId
          );
          return page?.openMode !== 'main';
        })
        .map((contribution) => ({
          pluginId: record.manifest.id,
          pluginName: record.manifest.displayName || record.manifest.name,
          contribution,
        }));
    });
  }

  listMenus(
    records: InstalledPluginRecord[]
  ): QualifiedPluginContribution<PluginMenuContribution>[] {
    return this.collect(records, (record) => record.manifest.contributes.menus ?? []);
  }

  listTray(
    records: InstalledPluginRecord[]
  ): Array<QualifiedPluginContribution<PluginTrayContribution> & { pluginName: string }> {
    return records.flatMap((record) => {
      const { manifest, approvedPermissions } = record;
      if (
        !this.isEnabled(record) ||
        !approvedPermissions.includes('ui.tray') ||
        !approvedPermissions.includes('commands.execute')
      )
        return [];
      const contribution = manifest.contributes.tray;
      if (!contribution) return [];
      try {
        validateCommandBindings(manifest.id, manifest.permissions, {
          commands: manifest.contributes.commands,
          tray: contribution,
        });
      } catch {
        return [];
      }
      return [
        {
          pluginId: manifest.id,
          pluginName: manifest.displayName || manifest.name,
          contribution,
        },
      ];
    });
  }

  listShortcuts(
    records: InstalledPluginRecord[]
  ): QualifiedPluginContribution<PluginShortcutContribution>[] {
    return this.collect(records, (record) => record.manifest.contributes.shortcuts ?? []);
  }

  listBackgroundTasks(
    records: InstalledPluginRecord[]
  ): QualifiedPluginContribution<PluginBackgroundTaskContribution>[] {
    return this.collect(records, (record) => record.manifest.contributes.backgroundTasks ?? []);
  }

  listKnowledgeEditors(records: InstalledPluginRecord[]): PluginKnowledgeEditorDescriptor[] {
    const result: PluginKnowledgeEditorDescriptor[] = [];
    for (const record of records) {
      if (!this.isEnabled(record)) continue;
      for (const contribution of record.manifest.contributes.knowledgeEditors ?? []) {
        const page = record.manifest.contributes.pages?.find(
          (item) => item.id === contribution.pageId
        );
        if (!page) continue;
        result.push({
          pluginId: record.manifest.id,
          editorId: contribution.id,
          pageId: contribution.pageId,
          title: contribution.title,
          contribution,
        });
      }
    }
    return result.sort((a, b) => a.title.localeCompare(b.title));
  }

  listSplashAnimationSources(
    records: InstalledPluginRecord[]
  ): PluginSplashAnimationSourceDescriptor[] {
    return records.flatMap((record) => {
      if (!this.isEnabled(record) || !record.approvedPermissions.includes('ui.contribute'))
        return [];
      try {
        validateStartupAnimationContributions(
          record.manifest.contributes.splashAnimations,
          record.manifest.id,
          record.manifest.permissions,
          record.manifest.contributes.pages
        );
      } catch {
        return [];
      }
      return (record.manifest.contributes.splashAnimations ?? []).flatMap((contribution) => {
        const entryPath = contribution.entry
          ? record.resolvedEntryPaths.splashAnimations?.[contribution.id]
          : undefined;
        const rootPath = contribution.entry
          ? resolveContributionRoot(entryPath, contribution.entry)
          : undefined;
        if (!entryPath || !rootPath) return [];
        if (contribution.editable && !record.approvedPermissions.includes('storage.self'))
          return [];
        return [
          {
            ...contribution,
            pluginId: record.manifest.id,
            pluginName: record.manifest.displayName || record.manifest.name,
            entryPath,
            rootPath,
          },
        ];
      });
    });
  }

  listSplashAnimations(records: InstalledPluginRecord[]): PluginSplashAnimationDescriptor[] {
    return this.listSplashAnimationSources(records).map(
      ({ entryPath: _entryPath, rootPath: _rootPath, ...descriptor }) => descriptor
    );
  }

  listAll(records: InstalledPluginRecord[]) {
    return {
      pages: this.listPages(records),
      windows: this.listWindows(records),
      widgets: this.listWidgets(records),
      desktopWidgets: this.listDesktopWidgets(records),
      commands: this.listCommands(records),
      menus: this.listMenus(records),
      tray: this.listTray(records),
      shortcuts: this.listShortcuts(records),
      backgroundTasks: this.listBackgroundTasks(records),
      knowledgeEditors: this.listKnowledgeEditors(records),
      browser: this.listBrowser(records),
      splashAnimations: this.listSplashAnimations(records),
    };
  }

  listBrowser(records: InstalledPluginRecord[]): BrowserActionEntry[] {
    return records.flatMap((record) => {
      const { manifest, approvedPermissions } = record;
      if (!this.isEnabled(record) || !approvedPermissions.includes('commands.execute')) return [];
      const commands = new Set(manifest.contributes.commands?.map((command) => command.id));
      return (manifest.contributes.browser ?? [])
        .filter(
          (entry: BrowserContribution) =>
            commands.has(entry.commandId) &&
            browserContributionPermissions(entry).every((permission) =>
              approvedPermissions.includes(permission as any)
            )
        )
        .map((entry) => ({
          ...entry,
          bindingId: `${manifest.id}:${entry.id}`,
          pluginId: manifest.id,
          pluginName: manifest.displayName || manifest.name,
        }));
    });
  }

  private collect<T>(
    records: InstalledPluginRecord[],
    pick: (record: InstalledPluginRecord) => T[]
  ): QualifiedPluginContribution<T>[] {
    const result: QualifiedPluginContribution<T>[] = [];
    for (const record of records) {
      if (!this.isEnabled(record)) continue;
      for (const contribution of pick(record)) {
        result.push({ pluginId: record.manifest.id, contribution });
      }
    }
    return result;
  }
}

function resolveContributionRoot(entryPath: string | undefined, relativeEntry: string | undefined) {
  if (!entryPath || !relativeEntry) return undefined;
  let root = entryPath;
  for (const _segment of relativeEntry.replaceAll('\\', '/').split('/').filter(Boolean)) {
    root = path.dirname(root);
  }
  return root;
}
