import { validateRemoteWidgetRuntime, validateWidgetContributions } from '@guyantools/plugin-sdk';
import type {
  InstalledPluginRecord,
  PluginBackgroundTaskContribution,
  PluginCommandContribution,
  PluginMenuContribution,
  PluginPageDescriptor,
  PluginShortcutContribution,
  PluginKnowledgeEditorDescriptor,
  PluginWindowContribution,
  PluginPageOpenMode,
} from '../../contracts/plugin_host';
import { getPluginPageRoutePath, isEmbeddedOnlyPluginPage } from '../../contracts/plugin_host';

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

  listAll(records: InstalledPluginRecord[]) {
    return {
      pages: this.listPages(records),
      windows: this.listWindows(records),
      widgets: this.listWidgets(records),
      commands: this.listCommands(records),
      menus: this.listMenus(records),
      shortcuts: this.listShortcuts(records),
      backgroundTasks: this.listBackgroundTasks(records),
      knowledgeEditors: this.listKnowledgeEditors(records),
    };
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
