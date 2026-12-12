import { describe, expect, it } from 'vitest';
import {
  getResponsiveWidgetSize,
  normalizeResponsiveWidgetSizes,
  resolveResponsiveWidgetBreakpoint,
} from './responsive_widget_size';

describe('responsive home widget sizes', () => {
  it('maps the agreed window width boundaries to narrow, standard, and wide profiles', () => {
    expect(resolveResponsiveWidgetBreakpoint(1024)).toBe('narrow');
    expect(resolveResponsiveWidgetBreakpoint(1025)).toBe('standard');
    expect(resolveResponsiveWidgetBreakpoint(1599)).toBe('standard');
    expect(resolveResponsiveWidgetBreakpoint(1600)).toBe('wide');
  });

  it('initializes missing profiles from the existing widget size', () => {
    expect(normalizeResponsiveWidgetSizes(undefined, { colSpan: 4, rowSpan: 2 })).toEqual({
      narrow: { colSpan: 4, rowSpan: 2 },
      standard: { colSpan: 4, rowSpan: 2 },
      wide: { colSpan: 4, rowSpan: 2 },
    });
  });

  it('preserves each saved profile and falls back only for missing profiles', () => {
    const profiles = normalizeResponsiveWidgetSizes(
      { narrow: { colSpan: 2, rowSpan: 2 }, wide: { colSpan: 6, rowSpan: 4 } },
      { colSpan: 4, rowSpan: 3 }
    );

    expect(profiles.standard).toEqual({ colSpan: 4, rowSpan: 3 });
    expect(getResponsiveWidgetSize(profiles, 'wide', { colSpan: 1, rowSpan: 1 })).toEqual({
      colSpan: 6,
      rowSpan: 4,
    });
  });
});
