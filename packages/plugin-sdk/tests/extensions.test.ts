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
    expect(PLUGIN_EXTENSION_LOCATIONS).toHaveLength(11);
    for (const location of PLUGIN_EXTENSION_LOCATIONS) {
      expect(isPluginExtensionLocation(location)).toBe(true);
      validateExtensionContributions(
        [{ ...entry, location, order: -10, when: 'selection.count >= 1' }],
        commandIds,
        grants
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
