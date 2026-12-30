import { describe, expect, it } from 'vitest';
import { isPluginThemeDescriptor, toNativePluginThemeDescriptor, toPluginThemeDescriptor } from './theme_bridge';

describe('plugin theme bridge', () => {
  it('maps host themes to the public token descriptor', () => {
    expect(toPluginThemeDescriptor('dark')).toEqual({
      mode: 'dark',
      tokensVersion: '1.0.0',
      tokenSnapshotId: '@guyantools/ui-core@1.0.0',
    });
  });

  it('rejects malformed theme events', () => {
    expect(isPluginThemeDescriptor({ mode: 'blue' })).toBe(false);
    expect(isPluginThemeDescriptor({ mode: 'light', tokensVersion: '1.0.0' })).toBe(true);
  });

  it('includes the independently selected material for native runtimes', () => {
    expect(toNativePluginThemeDescriptor({ theme: 'dark', surfaceMode: 'acrylic' })).toEqual({
      ...toPluginThemeDescriptor('dark'),
      surfaceMode: 'acrylic',
      motionPreference: 'enabled',
    });
    expect(toNativePluginThemeDescriptor({ theme: 'dark', surfaceMode: 'normal' }).surfaceMode).toBe('normal');
    expect(toNativePluginThemeDescriptor({ theme: 'light', surfaceMode: 'liquid-glass' }))
      .toMatchObject({ mode: 'light', surfaceMode: 'liquid-glass' });
  });

  it('keeps motion preference independent of the color and material modes', () => {
    for (const motionPreference of ['enabled', 'reduced', 'system'] as const) {
      expect(toNativePluginThemeDescriptor({ theme: 'light', surfaceMode: 'normal', motionPreference }))
        .toMatchObject({ mode: 'light', surfaceMode: 'normal', motionPreference });
    }
  });
});
