import { describe, it, expect } from 'vitest';
import {
  PLUGIN_EXTENSION_LOCATIONS,
  isPluginExtensionLocation,
  validateExtensionContributions,
} from '../src/extensions';
const commandIds = new Set(['demo.run']);
const grants = ['ui.contribute', 'commands.execute', 'system.notifications'];
const entry = { id: 'run', location: 'toolbar', title: 'Run', commandId: 'demo.run' };
describe('extension manifest', () => {
  it('preserves legacy manifests and accepts all named locations', () => {
    validateExtensionContributions(undefined, commandIds, undefined);
    expect(PLUGIN_EXTENSION_LOCATIONS).toHaveLength(12);
    for (const location of PLUGIN_EXTENSION_LOCATIONS) {
      expect(isPluginExtensionLocation(location)).toBe(true);
      validateExtensionContributions(
        [{ ...entry, location, order: -10, when: 'selection.count >= 1' }],
        commandIds,
        [...grants, 'ui.main-window']
      );
    }
  });
  it('rejects duplicate identities, invalid conditions, unknown fields and unowned commands', () => {
    for (const invalid of [
      null,
      {},
      [null],
      [entry, entry],
      ...[
        { id: ' ' },
        { id: 'widget:fake' },
        { location: 'constructor' },
        { title: ' ' },
        { order: 2.5 },
        { order: Infinity },
        { when: 'window.open()' },
        { when: 'unknown == 1' },
        { commandId: 'other.run' },
        { payload: { text: 'unsafe' } },
        { url: 'https://example.org' },
      ].map((patch) => [{ ...entry, ...patch }]),
    ])
      expect(() => validateExtensionContributions(invalid, commandIds, grants)).toThrow(
        'PLUGIN_CONTRIBUTION_INVALID'
      );
  });
  it('limits main-window content to validated Remote UI and requires explicit declarations', () => {
    const action = { ...entry, location: 'main.floating' };
    const allowed = [...grants, 'ui.main-window'];
    const root = { id: 1, tag: 'button', text: 'Click', events: { click: 2 } };
    expect(() => validateExtensionContributions([action], commandIds, grants)).toThrow(
      'ui.main-window'
    );
    validateExtensionContributions([{ ...action, icon: 'scan-line' }], commandIds, allowed);
    validateExtensionContributions([{ ...action, content: { root } }], commandIds, allowed);
    for (const invalid of [
      { ...entry, icon: 'scan-line' },
      { ...action, icon: 'svg:<svg/>' },
      { ...action, content: { root }, icon: 'scan-line' },
      { ...action, content: { root, html: '<script>' } },
      ...[
        { tag: 'script' },
        { tag: 'iframe' },
        { tag: 'input', props: { type: 'password' } },
        { props: { onclick: 'window.close()' } },
        { props: { style: 'position: fixed' } },
        { events: { keydown: 3 } },
        { events: { click: 0 } },
      ].map((update) => ({ ...action, content: { root: { ...root, ...update } } })),
    ])
      expect(() => validateExtensionContributions([invalid], commandIds, allowed)).toThrow(
        'PLUGIN_CONTRIBUTION_INVALID'
      );
  });
  it('accepts anchored and absolute main-window positions and rejects unsafe coordinates', () => {
    const action = { ...entry, location: 'main.floating' as const };
    const allowed = [...grants, 'ui.main-window'];
    for (const position of [
      { anchor: 'top-left' },
      { mode: 'anchor', anchor: 'center', offset: { x: -12.5, y: 8 } },
      { mode: 'absolute', x: 420, y: 96 },
    ])
      validateExtensionContributions([{ ...action, position }], commandIds, allowed);
    for (const position of [
      { anchor: 'middle' },
      { mode: 'anchor', anchor: 'top-left', offset: { x: '10' } },
      { mode: 'absolute', x: 0, y: 32769 },
      { mode: 'absolute', x: Number.POSITIVE_INFINITY, y: 0 },
      { mode: 'absolute', x: 0, y: 0, extra: true },
    ])
      expect(() =>
        validateExtensionContributions([{ ...action, position }], commandIds, allowed)
      ).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() =>
      validateExtensionContributions(
        [{ ...entry, position: { anchor: 'top-left' } }],
        commandIds,
        grants
      )
    ).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() =>
      validateExtensionContributions([{ ...entry, position: { anchor: 'top-left' } }], commandIds, [
        ...grants,
        'ui.main-window',
      ])
    ).toThrow('PLUGIN_CONTRIBUTION_INVALID');
  });
  it('requires scoped grants', () => {
    for (const removed of grants)
      expect(() =>
        validateExtensionContributions(
          [{ ...entry, location: 'notification' }],
          commandIds,
          grants.filter((p) => p !== removed)
        )
      ).toThrow('PLUGIN_PERMISSION_INVALID');
    validateExtensionContributions([entry], commandIds, grants.slice(0, 2));
  });
});
