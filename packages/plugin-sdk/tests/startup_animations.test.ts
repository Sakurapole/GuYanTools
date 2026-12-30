import { describe, expect, it } from 'vitest';
import { validateStartupAnimationContributions } from '../src/startup_animations';

describe('startup animation contributions', () => {
  it('binds one editor to one explicitly main-only page and keeps legacy playback', () => {
    const permissions = ['ui.contribute', 'storage.self'];
    const editable = {
      id: 'demo.lines',
      title: 'Lines',
      entry: 'splash/index.html',
      editable: true,
    };
    const bound = { ...editable, editorPageId: 'studio' };
    const page = { id: 'studio', openMode: 'main' };
    const validate = (items: unknown, pages: { id: string; openMode?: string }[] = [page]) =>
      validateStartupAnimationContributions(items, 'demo', permissions, pages);
    expect(() => validate([editable], [])).not.toThrow();
    expect(() => validate([bound])).not.toThrow();
    for (const pages of [
      [],
      [page, page],
      [{ id: 'other', openMode: 'main' }],
      [{ id: 'studio' }],
      [{ ...page, openMode: 'window' }],
      [{ ...page, openMode: 'both' }],
    ])
      expect(() => validate([bound], pages)).toThrow(/editorPageId/);
    expect(() => validate([{ ...bound, editable: false }])).toThrow(/editorPageId/);
    expect(() => validate([bound, { ...bound, id: 'demo.other' }])).toThrow(/editorPageId/);
    expect(() =>
      validateStartupAnimationContributions([bound], 'demo', ['ui.contribute'], [page])
    ).toThrow(/storage.self/);
  });

  it('accepts a namespaced declarative animation with safe colors', () => {
    expect(() =>
      validateStartupAnimationContributions(
        [
          {
            id: 'demo.orbit',
            title: 'Orbit',
            entry: 'dist/splash.html',
            effect: 'orbit',
            primaryColor: '#112233',
            secondaryColor: '#aabbcc',
          },
        ],
        'demo',
        ['ui.contribute']
      )
    ).not.toThrow();
  });

  it('rejects unsafe ids, effects, colors and missing UI approval', () => {
    expect(() =>
      validateStartupAnimationContributions(
        [{ id: 'orbit', title: 'Orbit', entry: 'dist/splash.html', effect: 'orbit' }],
        'demo',
        ['ui.contribute']
      )
    ).toThrow();
    expect(() =>
      validateStartupAnimationContributions(
        [
          {
            id: 'demo.orbit',
            title: 'Orbit',
            entry: 'dist/splash.html',
            effect: 'orbit',
            primaryColor: 'red',
          },
        ],
        'demo',
        ['ui.contribute']
      )
    ).toThrow();
    expect(() =>
      validateStartupAnimationContributions(
        [{ id: 'demo.orbit', title: 'Orbit', entry: 'dist/splash.html', effect: 'orbit' }],
        'demo',
        []
      )
    ).toThrow('PLUGIN_PERMISSION_INVALID');
  });
});
