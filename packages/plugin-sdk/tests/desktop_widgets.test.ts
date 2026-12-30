import { describe, expect, it } from 'vitest';
import { validateDesktopWidgetContributions } from '../src/desktop_widgets';

const nativeWindows = [{ id: 'resources', role: 'desktop-widget' }];

describe('desktop widget contributions', () => {
  it('accepts a native desktop component bound to a desktop-widget window', () => {
    expect(() =>
      validateDesktopWidgetContributions(
        [
          {
            id: 'resources',
            title: 'Resources',
            render: 'native',
            windowId: 'resources',
            size: { colSpan: 4, rowSpan: 2 },
          },
        ],
        ['ui.contribute', 'ui.native-window'],
        nativeWindows,
        'org.example.monitor'
      )
    ).not.toThrow();
  });

  it('only accepts declarative actions owned and approved for a widget', () => {
    const row = {
      id: 'status',
      title: 'Status',
      render: 'declarative',
      actionId: 'demo.open',
      actionLabel: 'Open',
    };
    const check = (grants: string[], visibility: 'widget' | 'internal', owner = 'demo') =>
      validateDesktopWidgetContributions([row], grants, undefined, owner, [
        { id: row.actionId, title: 'Open', visibility },
      ]);
    const allowed = ['ui.contribute', 'commands.execute'];
    expect(() => check(allowed, 'widget')).not.toThrow();
    expect(() => check(allowed, 'internal')).toThrow('invalid widget command');
    expect(() => check(allowed, 'widget', 'other')).toThrow('invalid widget command');
    expect(() => check(['ui.contribute'], 'widget')).toThrow('commands.execute');
  });

  it('does not silently install worker components on a native plugin', () => {
    for (const row of [
      { id: 'summary', title: 'Status', render: 'declarative' },
      { id: 'meter', title: 'Meter', render: 'remote', entry: 'dist/worker.js' },
    ]) {
      expect(() =>
        validateDesktopWidgetContributions(
          [row],
          ['ui.contribute', 'ui.native-window'],
          nativeWindows,
          'org.monitor'
        )
      ).toThrow('PLUGIN_RUNTIME_INCOMPATIBLE');
    }
  });

  it('rejects a native component bound to a tool window', () => {
    expect(() =>
      validateDesktopWidgetContributions(
        [{ id: 'settings', title: 'Settings', render: 'native', windowId: 'settings' }],
        ['ui.contribute', 'ui.native-window'],
        [{ id: 'settings', role: 'tool-window' }]
      )
    ).toThrow('windowId');
  });

  it('rejects ambiguous identities, invalid optional values and missing grants', () => {
    const widget = { id: 'cpu', render: 'native', title: 'CPU', windowId: 'resources' };
    const grants = ['ui.contribute', 'ui.native-window'];
    const validate = (rows: unknown[], permissions = grants) =>
      validateDesktopWidgetContributions(rows, permissions, nativeWindows, 'org.monitor');
    expect(() => validate([widget, widget])).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    for (const field of [
      { size: 0 },
      { minSize: null },
      { maxSize: false },
      { id: 'org.monitor.cpu' },
      { windowId: 1 },
      { alwaysOnTop: 'yes' },
      { clickThrough: null },
      { size: { colSpan: 3, rowSpan: 2 }, maxSize: { colSpan: 2, rowSpan: 4 } },
    ])
      expect(() => validate([{ ...widget, ...field }])).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    for (const grant of grants)
      expect(() => validate([widget], [grant])).toThrow('PLUGIN_PERMISSION_INVALID');
    expect(() => validate([], [])).not.toThrow();
  });

  it('reserves only package-relative JS modules for a remote contribution', () => {
    const validate = (entry: string) =>
      validateDesktopWidgetContributions(
        [{ id: 'lyrics', title: 'Lyrics', render: 'remote', entry }],
        ['ui.contribute']
      );
    expect(() => validate('dist/lyrics.js')).not.toThrow();
    for (const path of [
      'dist/../entry.js',
      'dist/ folder/entry.js',
      'dist/index.html',
      'dist/app.js?dev',
      'dist//app.js',
    ]) {
      expect(() => validate(path)).toThrow('PLUGIN_ENTRY_INVALID');
    }
  });

  it('rejects invalid bounds and remote paths', () => {
    expect(() =>
      validateDesktopWidgetContributions(
        [{ id: 'bad', title: 'Bad', render: 'declarative', size: { colSpan: 0, rowSpan: 2 } }],
        ['ui.contribute']
      )
    ).toThrow('desktopWidgets.bad');
    expect(() =>
      validateDesktopWidgetContributions(
        [{ id: 'remote', title: 'Remote', render: 'remote', entry: '../widget.js' }],
        ['ui.contribute']
      )
    ).toThrow('entry');
  });
});
