import type {
  HomeWidgetType,
  ResponsiveWidgetBreakpoint,
  ResponsiveWidgetSizes,
  WidgetSpan,
} from '@/contracts/home_widget';
import { getHomeWidgetDefinition } from './registry';
import { normalizeWidgetSpan } from './widget_size';

export const RESPONSIVE_WIDGET_BREAKPOINTS: Record<ResponsiveWidgetBreakpoint, number> = {
  narrow: 1024,
  standard: 1599,
  wide: Number.POSITIVE_INFINITY,
};

export function resolveResponsiveWidgetBreakpoint(windowWidth: number): ResponsiveWidgetBreakpoint {
  if (windowWidth <= RESPONSIVE_WIDGET_BREAKPOINTS.narrow) return 'narrow';
  if (windowWidth <= RESPONSIVE_WIDGET_BREAKPOINTS.standard) return 'standard';
  return 'wide';
}

export function normalizeResponsiveWidgetSizes(
  value: Partial<ResponsiveWidgetSizes> | undefined,
  fallback: WidgetSpan & { widgetType?: HomeWidgetType }
): ResponsiveWidgetSizes {
  const definition = fallback.widgetType && getHomeWidgetDefinition(fallback.widgetType);
  const normalizeProfile = (profile: WidgetSpan | undefined) => {
    const span = normalizeWidgetSpan(
      profile?.colSpan ?? fallback.colSpan,
      profile?.rowSpan ?? fallback.rowSpan
    );
    if (!definition?.presetOnly || !definition.supportedSizes.length) return span;

    // Older layouts allowed custom spans. Keep each breakpoint as close to its saved size as possible.
    const distance = (size: WidgetSpan) =>
      Math.abs(size.colSpan - span.colSpan) + Math.abs(size.rowSpan - span.rowSpan);
    const { colSpan, rowSpan } = definition.supportedSizes.reduce((best, size) =>
      distance(size) < distance(best) ? size : best
    );
    return { colSpan, rowSpan };
  };

  return {
    narrow: normalizeProfile(value?.narrow),
    standard: normalizeProfile(value?.standard),
    wide: normalizeProfile(value?.wide),
  };
}

export function getResponsiveWidgetSize(
  sizes: Partial<ResponsiveWidgetSizes> | undefined,
  breakpoint: ResponsiveWidgetBreakpoint,
  fallback: WidgetSpan
): WidgetSpan {
  return normalizeResponsiveWidgetSizes(sizes, fallback)[breakpoint];
}
