import { PluginApiError } from '../plugin_api_error';

interface LayoutWidget {
  id: string;
  sourceType: string;
  widgetType: string;
  widgetConfig?: string | null;
}

export interface WorkspaceDatabase {
  getActiveHomeWorkspaceKey(): Promise<string>;
  listHomeWorkspaces(): Promise<Array<{ key: string; name: string }>>;
  getHomeLayoutMetadata(key: string): Promise<{
    workspaceKey: string;
    categories: Array<{ widgets: LayoutWidget[] }>;
  }>;
}

export class WorkspaceService {
  constructor(private readonly getDatabase: () => WorkspaceDatabase) {}

  async getCurrentWorkspace() {
    const db = this.getDatabase();
    const workspaceKey = await db.getActiveHomeWorkspaceKey();
    const profile = (await db.listHomeWorkspaces()).find((item) => item.key === workspaceKey);
    if (!workspaceKey || !profile?.name?.trim()) {
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_WORKSPACE_UNAVAILABLE');
    }
    return { workspaceKey, name: profile.name };
  }

  async requireActive(workspaceKey: string) {
    if ((await this.getDatabase().getActiveHomeWorkspaceKey()) !== workspaceKey) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_WORKSPACE_CHANGED');
    }
  }

  async requireWidgetOwner(
    workspaceKey: string,
    pluginId: string,
    instanceId: string,
    widgetId?: string
  ) {
    // Metadata includes widgetConfig without loading embedded background images or videos.
    const layout = await this.getDatabase().getHomeLayoutMetadata(workspaceKey);
    const matches = layout.categories
      .flatMap((category) => category.widgets)
      .filter((widget) => widget.id === instanceId);
    const widget = matches[0];
    if (
      layout.workspaceKey === workspaceKey &&
      matches.length === 1 &&
      widget.sourceType === 'plugin' &&
      widget.widgetType === 'plugin' &&
      widget.widgetConfig
    ) {
      try {
        const config = JSON.parse(widget.widgetConfig);
        if (
          config?.pluginId === pluginId &&
          typeof config.widgetId === 'string' &&
          config.widgetId.trim() &&
          (widgetId === undefined || config.widgetId === widgetId)
        )
          return;
      } catch {
        // Treat malformed imported layouts like missing instances.
      }
    }
    throw new PluginApiError('OWNER_MISMATCH', 'PLUGIN_WIDGET_INSTANCE_DENIED');
  }
}
