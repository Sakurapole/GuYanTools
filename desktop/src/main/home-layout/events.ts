import type { HomeWidgetDto } from '@/contracts/home_layout';
import type { PluginWidgetConfig, ResponsiveWidgetSizes } from '@/contracts/home_widget';
import { getActiveHomeWorkspaceKey } from '../home-profile/ipc';
import { dbManager } from '../../core/database';
import { emitPluginDomainEvent, isDomainIdentifier } from '../plugin-host/domain_events';

type Widget = Pick<HomeWidgetDto, 'id' | 'categoryId' | 'sourceType' | 'colSpan' | 'rowSpan'> & {
  widgetConfig?: string;
  responsiveSizes?: string;
};
type Layout = { categories: { widgets: Widget[] }[] };

export function layoutWidgets(layout: Layout) {
  return layout.categories.flatMap((category) => category.widgets);
}

export async function savedWidgets(key?: string) {
  try {
    const workspaceKey = key ?? (await getActiveHomeWorkspaceKey());
    const layout: Layout = await dbManager.getDatabase().getHomeLayoutMetadata(workspaceKey);
    return { workspaceKey, widgets: layoutWidgets(layout) };
  } catch {
    // Missing metadata must neither prevent edits nor invent an owner or a creation.
    return undefined;
  }
}

function parse<T>(json?: string): T | undefined {
  try {
    return json ? JSON.parse(json) : undefined;
  } catch {
    return undefined;
  }
}

function pluginWidgets(widgets: Widget[]) {
  const result = new Map<string, { pluginId: string; widgetId: string; widget: Widget }>();
  for (const widget of widgets) {
    if (widget.sourceType !== 'plugin' || !isDomainIdentifier(widget.id)) continue;
    const config = parse<PluginWidgetConfig>(widget.widgetConfig);
    if (!isDomainIdentifier(config?.pluginId) || !isDomainIdentifier(config?.widgetId)) continue;
    const { pluginId, widgetId } = config;
    result.set(JSON.stringify([pluginId, widgetId, widget.id]), { pluginId, widgetId, widget });
  }
  return result;
}

function resized(before: Widget, after: Widget) {
  if (before.colSpan !== after.colSpan || before.rowSpan !== after.rowSpan) return true;
  if (before.responsiveSizes === after.responsiveSizes) return false;
  const a = parse<ResponsiveWidgetSizes>(before.responsiveSizes);
  const b = parse<ResponsiveWidgetSizes>(after.responsiveSizes);
  return (['narrow', 'standard', 'wide'] as const).some(
    (key) => a?.[key]?.colSpan !== b?.[key]?.colSpan || a?.[key]?.rowSpan !== b?.[key]?.rowSpan
  );
}

// Compare persisted identities within one workspace, including full layout replacements.
export function emitWidgetChanges(workspaceKey: string, previous: Widget[], current: Widget[]) {
  const before = pluginWidgets(previous);
  const after = pluginWidgets(current);
  for (const [key, { pluginId, widgetId, widget }] of before) {
    if (!after.has(key)) {
      emitPluginDomainEvent({
        name: 'widget.deleted',
        workspaceKey,
        pluginId,
        data: { widgetId, instanceId: widget.id },
      });
    }
  }
  for (const [key, { pluginId, widgetId, widget }] of after) {
    const old = before.get(key);
    if (old && !resized(old.widget, widget)) continue;
    const { id: instanceId, colSpan, rowSpan } = widget;
    emitPluginDomainEvent({
      name: old ? 'widget.resized' : 'widget.created',
      workspaceKey,
      pluginId,
      data: { widgetId, instanceId, colSpan, rowSpan },
    });
  }
}
