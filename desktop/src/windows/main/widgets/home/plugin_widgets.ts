import { inject, onMounted, onUnmounted, provide, shallowRef } from 'vue';
import type { InjectionKey, ShallowRef } from 'vue';
import type { PluginContributionsSummary, PluginWidgetContribution } from '@/contracts/plugin_host';
import type { PluginWidgetConfig, WidgetConfig, WidgetSpan } from '@/contracts/home_widget';
import { resolvePluginWidgetSizes } from '@guyantools/plugin-sdk';
import type { ResponsiveWidgetSizes } from '@/contracts/home_widget';
import { normalizeResponsiveWidgetSizes } from './responsive_widget_size';

export type HomePluginWidget = PluginContributionsSummary['widgets'][number];
const catalogKey: InjectionKey<ShallowRef<HomePluginWidget[] | undefined>> =
  Symbol('home-plugin-widgets');

export function providePluginWidgets() {
  const widgets = shallowRef<HomePluginWidget[]>();
  provide(catalogKey, widgets);
  let version = 0;
  let unsubscribe: (() => void) | undefined;
  async function refresh() {
    const request = ++version;
    try {
      const summary = await window.pluginHostApi.listContributions();
      if (request === version) {
        widgets.value = summary.widgets.filter(
          ({ contribution }) => (contribution.target ?? 'home') === 'home'
        );
      }
    } catch {
      if (request === version) widgets.value = [];
    }
  }
  onMounted(() => {
    unsubscribe = window.pluginHostApi?.onContributionsChanged(refresh);
    void refresh();
  });
  onUnmounted(() => {
    ++version;
    unsubscribe?.();
  });
}

export function usePluginWidgets() {
  return inject(catalogKey, () => shallowRef<HomePluginWidget[] | undefined>([]), true);
}

export function pluginWidgetConfig(widget: HomePluginWidget): PluginWidgetConfig {
  return {
    pluginId: widget.pluginId,
    widgetId: widget.contribution.id,
    layout: widget.contribution.layout ?? 'responsive',
  };
}

export function findPluginWidget(widgets: HomePluginWidget[] | undefined, config?: WidgetConfig) {
  if (!config || typeof config !== 'object' || !('pluginId' in config) || !('widgetId' in config))
    return;
  return widgets?.find(
    ({ pluginId, contribution }) =>
      pluginId === config.pluginId && contribution.id === config.widgetId
  );
}

export function constrainWidgetSpan(
  widget: PluginWidgetContribution | undefined,
  size: WidgetSpan
): WidgetSpan {
  if (widget?.layout === 'fixed' && widget.size) return { ...widget.size };
  const limit = (axis: keyof WidgetSpan) =>
    Math.min(widget?.maxSize?.[axis] ?? 12, Math.max(widget?.minSize?.[axis] ?? 1, size[axis]));
  return { colSpan: limit('colSpan'), rowSpan: limit('rowSpan') };
}

export function pluginWidgetSizes(
  widget: PluginWidgetContribution,
  saved?: Partial<ResponsiveWidgetSizes>
) {
  const defaults = resolvePluginWidgetSizes(widget);
  const profiles = normalizeResponsiveWidgetSizes({ ...defaults, ...saved }, defaults.standard);
  return {
    narrow: constrainWidgetSpan(widget, profiles.narrow),
    standard: constrainWidgetSpan(widget, profiles.standard),
    wide: constrainWidgetSpan(widget, profiles.wide),
  };
}

export function describePluginWidgetSize(widget: PluginWidgetContribution) {
  const sizes = pluginWidgetSizes(widget);
  const label = ({ colSpan, rowSpan }: WidgetSpan) => colSpan + ' × ' + rowSpan;
  if (widget.layout === 'fixed') return '固定尺寸 · ' + label(sizes.standard);
  return (
    '响应式 · 窄屏 ' +
    label(sizes.narrow) +
    ' / 标准 ' +
    label(sizes.standard) +
    ' / 宽屏 ' +
    label(sizes.wide)
  );
}

/** A queued create can outlive the selected profile or the layout that requested it. */
export async function persistWidgetCreation(
  save: () => Promise<unknown>,
  isCurrent: () => boolean,
  onPersisted?: () => void
) {
  if (onPersisted && !isCurrent()) return;
  await save();
  if (onPersisted && isCurrent()) onPersisted();
}
