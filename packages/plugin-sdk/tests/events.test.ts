import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  isPluginEventName,
  PLUGIN_EVENT_PERMISSIONS,
  type PluginEventEnvelope,
  type PluginEventName,
  validateEventContributions,
} from '../src/events';

const commandIds = new Set(['demo.run', 'demo.refresh']);
const entry = { event: 'files.changed', commandId: 'demo.run' };
const permissions = ['commands.execute', 'background.run', 'files.read'];

describe('plugin event catalogue', () => {
  it('uses exact names and a closed set of existing grants', () => {
    const expected = {
      public: ['app.started', 'app.exiting', 'app.foreground', 'app.background', 'theme.changed'],
      'workspace.read': ['workspace.changed'],
      'data.settings.read': ['settings.changed'],
      'storage.self': ['plugin.stateChanged'],
      'ui.contribute': [
        'widget.created',
        'widget.deleted',
        'widget.visible',
        'widget.hidden',
        'widget.resized',
        'desktop.instance',
      ],
      'network.fetch': ['network.changed'],
      'downloads.manage': ['downloads.completed', 'downloads.failed'],
      'data.project.read': [
        'ssh.connected',
        'ssh.disconnected',
        'ftp.uploaded',
        'ftp.downloaded',
      ],
      'knowledge.read': [
        'knowledge.created',
        'knowledge.updated',
        'knowledge.deleted',
      ],
      'todo.read': [
        'todo.created',
        'todo.completed',
        'todo.due',
      ],
      'ssh.sessions.read': ['ssh.session.changed', 'ssh.output'],
      'system.clipboard': ['clipboard.sent'],
      'files.read': ['files.selected', 'files.imported', 'files.changed'],
    };
    expect(Object.keys(PLUGIN_EVENT_PERMISSIONS).sort()).toEqual(
      Object.values(expected).flat().sort()
    );
    for (const [permission, names] of Object.entries(expected)) {
      for (const name of names) {
        if (!isPluginEventName(name)) throw new Error(name);
        expect(PLUGIN_EVENT_PERMISSIONS[name]).toBe(permission === 'public' ? null : permission);
      }
    }
    for (const key of [
      'constructor',
      '__proto__',
      'toString',
      'files.*',
      'app.started ',
      null,
      ['app.started'],
    ]) {
      expect(isPluginEventName(key)).toBe(false);
    }
    expectTypeOf<PluginEventEnvelope<'theme.changed'>['data']['mode']>().toEqualTypeOf<
      'light' | 'dark' | undefined
    >();
    expectTypeOf<PluginEventEnvelope['name']>().toEqualTypeOf<PluginEventName>();
  });
});

describe('validateEventContributions', () => {
  it('preserves old manifests and allows distinct event-command pairs', () => {
    validateEventContributions(undefined, commandIds, undefined);
    validateEventContributions([], commandIds, undefined);
    validateEventContributions(
      [entry, { ...entry, commandId: 'demo.refresh' }, { ...entry, event: 'app.started' }],
      commandIds,
      permissions
    );
  });

  it('rejects invalid, unknown, unowned, duplicate and excessive declarations', () => {
    for (const invalid of [
      null,
      {},
      [null],
      [[entry]],
      [{}],
      [Object.create(entry)],
      [entry, entry],
      [{ ...entry, event: 'toString' }],
      [{ ...entry, event: 'app.*' }],
      [{ ...entry, commandId: 'other.run' }],
      [{ ...entry, schedule: 'every:5m' }],
      [{ ...entry, commandId: '' }],
      Array.from({ length: 33 }, (_, i) => ({ ...entry, commandId: 'demo.' + i })),
    ]) {
      expect(() =>
        validateEventContributions(
          invalid,
          new Set([...commandIds, '', ...Array.from({ length: 33 }, (_, i) => 'demo.' + i)]),
          permissions
        )
      ).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    }
  });

  it('checks the event grant and both background command grants', () => {
    for (const missing of permissions) {
      expect(() =>
        validateEventContributions(
          [entry],
          commandIds,
          permissions.filter((p) => p !== missing)
        )
      ).toThrow('PLUGIN_PERMISSION_INVALID');
    }
    expect(() =>
      validateEventContributions([{ ...entry, event: 'app.started' }], commandIds, undefined)
    ).toThrow('PLUGIN_PERMISSION_INVALID');
  });
});
