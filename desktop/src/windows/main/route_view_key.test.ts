import { describe, expect, it } from 'vitest';
import { resolveRouteViewKey } from './route_view_key';

describe('resolveRouteViewKey', () => {
  it('prefers meta.viewKey so sub-routes share one persistent page shell', () => {
    expect(
      resolveRouteViewKey({
        path: '/components/gt-button',
        meta: { title: '组件库', viewKey: '/components' },
      })
    ).toBe('/components');
    expect(
      resolveRouteViewKey({
        path: '/components/gt-card',
        meta: { title: '组件库', viewKey: '/components' },
      })
    ).toBe('/components');
  });

  it('falls back to route.path when meta.viewKey is absent or blank', () => {
    expect(resolveRouteViewKey({ path: '/plugins', meta: { title: '插件平台' } })).toBe('/plugins');
    expect(resolveRouteViewKey({ path: '/settings', meta: { viewKey: '   ' } })).toBe('/settings');
    expect(resolveRouteViewKey({ path: '/home' })).toBe('/home');
  });
});
