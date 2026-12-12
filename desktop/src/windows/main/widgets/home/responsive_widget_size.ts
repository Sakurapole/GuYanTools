import type {
  ResponsiveWidgetBreakpoint,
  ResponsiveWidgetSizes,
  WidgetSpan,
} from '@/contracts/home_widget';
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
  fallback: WidgetSpan
): ResponsiveWidgetSizes {
  const normalizedFallback = normalizeWidgetSpan(fallback.colSpan, fallback.rowSpan);
  const normalizeProfile = (profile: WidgetSpan | undefined) =>
    normalizeWidgetSpan(
      profile?.colSpan ?? normalizedFallback.colSpan,
      profile?.rowSpan ?? normalizedFallback.rowSpan
    );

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
