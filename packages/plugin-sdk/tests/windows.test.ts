import { describe, expect, it } from 'vitest';
import { validatePluginWindowContributions } from '../src/windows';

const pages = new Set(['main']);
const permissions = ['ui.contribute'];

describe('plugin window contributions', () => {
  it('accepts a page-backed standalone window with bounded dimensions', () => {
    expect(() =>
      validatePluginWindowContributions(
        [{ id: 'player', title: 'Player', pageId: 'main', width: 960, height: 640 }],
        pages,
        permissions
      )
    ).not.toThrow();
  });

  it.each([
    [{ id: 'Player', title: 'Player', pageId: 'main' }],
    [{ id: 'player', title: 'Player', pageId: 'missing' }],
    [{ id: 'player', title: 'Player', pageId: 'main', minWidth: 1200, width: 800 }],
  ])('rejects invalid standalone window %#', (window) => {
    expect(() => validatePluginWindowContributions([window], pages, permissions)).toThrow(
      'PLUGIN_CONTRIBUTION_INVALID'
    );
  });

  it('requires ui.contribute permission', () => {
    expect(() =>
      validatePluginWindowContributions([{ id: 'player', title: 'Player', pageId: 'main' }], pages, [])
    ).toThrow('PLUGIN_PERMISSION_INVALID');
  });
});
