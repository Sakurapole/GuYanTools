import { describe, expect, it } from 'vitest';
import { normalizeWidgetSpan, resolveWidgetSizeTier } from './widget_size';

describe('home widget size rules', () => {
  it('classifies compact sizes only when both dimensions are at most two', () => {
    expect(resolveWidgetSizeTier(2, 2)).toBe('compact');
    expect(resolveWidgetSizeTier(3, 2)).toBe('standard');
    expect(resolveWidgetSizeTier(2, 3)).toBe('standard');
  });

  it('classifies expanded sizes only when both minimum dimensions are met', () => {
    expect(resolveWidgetSizeTier(4, 3)).toBe('expanded');
    expect(resolveWidgetSizeTier(12, 12)).toBe('expanded');
    expect(resolveWidgetSizeTier(4, 2)).toBe('standard');
    expect(resolveWidgetSizeTier(3, 3)).toBe('standard');
  });

  it('normalizes dimensions to integer values from one through twelve', () => {
    expect(normalizeWidgetSpan(0, 99)).toEqual({ colSpan: 1, rowSpan: 12 });
    expect(normalizeWidgetSpan(4.8, 2.2)).toEqual({ colSpan: 4, rowSpan: 2 });
    expect(normalizeWidgetSpan(Number.NaN, undefined)).toEqual({ colSpan: 1, rowSpan: 1 });
  });
});
