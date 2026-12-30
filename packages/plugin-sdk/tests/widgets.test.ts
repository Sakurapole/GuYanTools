import { describe, expect, it } from 'vitest';
import {
  isPluginWidgetSizeAllowed,
  resolvePluginWidgetSizes,
  validateWidgetContributions,
  validateRemoteWidgetRuntime,
  type PluginWidgetContribution,
} from '../src/widgets';

const commands = new Set(['demo.refresh', 'demo.open']);
const pages = new Set(['main']);
const permissions = ['ui.contribute', 'commands.execute'];
const base = { id: 'stats', title: 'Stats' };
const custom = { ...base, render: 'custom', entry: 'dist/cards/index.html' } as const;
const action = { id: 'open', label: 'Open', commandId: 'demo.open' };
const size = (colSpan: number, rowSpan: number) => ({ colSpan, rowSpan });
function check(widget: unknown, grants = permissions) {
  validateWidgetContributions([widget], commands, grants, pages);
}

describe('home widget manifest', () => {
  it('retains legacy defaults, fixed layout and single command actions', () => {
    validateWidgetContributions(undefined, commands, undefined);
    check({ ...base, dataCommandId: 'demo.refresh', actionId: 'demo.open', actionLabel: 'Open' });
    expect(resolvePluginWidgetSizes(base)).toEqual({
      narrow: size(2, 2),
      standard: size(4, 2),
      wide: size(4, 3),
    });
    const fixed: PluginWidgetContribution = { ...custom, layout: 'fixed', size: size(3, 2) };
    check(fixed);
    expect(resolvePluginWidgetSizes(fixed)).toEqual({
      narrow: size(3, 2),
      standard: size(3, 2),
      wide: size(3, 2),
    });
    expect(isPluginWidgetSizeAllowed(fixed, size(4, 2))).toBe(false);
    expect(isPluginWidgetSizeAllowed(fixed, size(3, 2))).toBe(true);
  });

  it('allows declared pages, package HTML, and several explicit actions', () => {
    check({
      ...custom,
      pageId: 'main',
      actions: [action, { id: 'refresh', label: 'Refresh', commandId: 'demo.refresh' }],
    });
    check({ ...base, render: 'declarative', pageId: 'main', actions: [action] });
    check({ ...custom, entry: './card.html' }, ['ui.contribute']);
  });

  it('accepts a path for a single declarative home widget action', () => {
    const widget = { ...base, actionId: 'demo.open', actionIconPath: 'M12 2v10' };
    check(widget);
    for (const change of [
      { actionId: undefined },
      { actionIconPath: '<path />' },
      { actions: [action] },
      { dataCommandId: 'demo.refresh' },
      { pageId: 'main' },
      { windowId: 'main' },
      { target: 'sidebar' },
      { render: 'custom', entry: 'dist/cards/index.html' },
      {
        render: 'remote',
        target: 'home',
        remoteUiVersion: 1,
        entry: 'dist/cards/main.js',
        actionId: undefined,
      },
    ])
      expect(() => check({ ...widget, ...change })).toThrow('actionIconPath');
  });

  it('rejects incompatible render modes, invalid page references and unsafe entries', () => {
    for (const bad of [
      { ...base, render: 'unknown' },
      { ...base, entry: 'card.html' },
      { ...base, render: 'custom' },
      { ...custom, target: 'sidebar' },
      { ...custom, pageId: 'missing' },
      { ...base, pageId: '' },
      ...[
        null,
        '',
        '../index.html',
        'a/../index.html',
        'a//b.html',
        '/card.html',
        'C:/card.html',
        'https://host/card.html',
        'file:///card.html',
        'dist%2fcard.html',
        'dist' + String.fromCharCode(92) + 'card.html',
        'a.html?b',
        'a.html#fragment',
        'widget.js',
        'widget.html ',
      ].map((entry) => ({ ...custom, entry })),
    ])
      expect(() => check(bad)).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() => check(custom, [])).toThrow('PLUGIN_PERMISSION_INVALID');
  });

  it('accepts only versioned home modules without declarative commands in a worker', () => {
    const remote = {
      ...base,
      render: 'remote',
      target: 'home',
      remoteUiVersion: 1,
      entry: 'dist/widgets/stats.js',
    } as const;
    check(remote, ['ui.contribute']);
    check({ ...remote, entry: './stats.js', pageId: 'main' });
    expect(() => check(remote, [])).toThrow('ui.contribute');
    for (const change of [
      { target: undefined },
      { target: 'settings' },
      { remoteUiVersion: undefined },
      { remoteUiVersion: 2 },
      { remoteUiVersion: '1' },
      { dataCommandId: 'demo.refresh' },
      { actions: [] },
      { actionId: 'demo.open' },
      { actionLabel: 'Open' },
      { pageId: 'other' },
      ...[
        undefined,
        '../a.js',
        '/a.js',
        'a/./b.js',
        'https://host/a.js',
        'a%2fb.js',
        'a\\b.js',
        'a.html',
        'a.ts',
        'a.mjs',
        'a.js?v=1',
        'a#b.js',
      ].map((entry) => ({ entry })),
    ])
      expect(() => check({ ...remote, ...change })).toThrow('widgets.stats');
    for (const widget of [base, custom])
      expect(() => check({ ...widget, remoteUiVersion: 1 })).toThrow('remoteUiVersion');
    const contributes = { widgets: [remote] };
    for (const runtime of ['worker', 'hybrid']) {
      validateRemoteWidgetRuntime({
        runtime,
        contributes,
        entry: { worker: 'worker.html', ui: 'index.html' },
      });
      expect(() => validateRemoteWidgetRuntime({ runtime, contributes })).toThrow('entry.worker');
    }
    expect(() => validateRemoteWidgetRuntime({ runtime: 'ui', contributes })).toThrow('runtime');
    expect(() =>
      validateRemoteWidgetRuntime({
        runtime: 'hybrid',
        contributes,
        entry: { worker: 'worker.html' },
      })
    ).toThrow('entry.ui');
    expect(() => validateWidgetContributions([remote, base], commands, permissions, pages)).toThrow(
      /widgets.stats.*duplicate id/
    );
  });

  it('checks action ownership, unique ids, labels and permission', () => {
    for (const actions of [
      null,
      {},
      [null],
      [action, action],
      [{ ...action, label: ' ' }],
      [{ ...action, id: '' }],
      [{ ...action, commandId: 'other.run' }],
      [{ ...action, extra: 1 }],
    ]) {
      expect(() => check({ ...base, actions })).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    }
    expect(() => check({ ...custom, actions: [action] }, ['ui.contribute'])).toThrow(
      'PLUGIN_PERMISSION_INVALID'
    );
  });

  it('validates both dimensions, explicit and implicit profiles, and min/max ordering', () => {
    const widget = {
      ...base,
      minSize: size(2, 2),
      maxSize: size(6, 4),
      size: size(4, 3),
      responsiveSizes: { wide: size(6, 4) },
    };
    check(widget);
    expect(resolvePluginWidgetSizes(widget)).toEqual({
      narrow: size(4, 3),
      standard: size(4, 3),
      wide: size(6, 4),
    });
    expect(isPluginWidgetSizeAllowed(widget, size(2, 2))).toBe(true);
    expect(isPluginWidgetSizeAllowed(widget, size(6, 4))).toBe(true);
    expect(isPluginWidgetSizeAllowed(widget, size(3, 5))).toBe(false);
    for (const change of [
      { minSize: size(0, 1) },
      { maxSize: size(1, 13) },
      { minSize: size(2, 2.5) },
      { maxSize: null },
      { minSize: size(6, 3), maxSize: size(5, 4) },
      { size: size(1, 2) },
      { responsiveSizes: { narrow: size(4, 1) } },
      { responsiveSizes: { wide: size(7, 2) } },
      { responsiveSizes: { mobile: size(2, 2) } },
      { layout: 'fixed' },
    ])
      expect(() => check({ ...widget, ...change })).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() => check({ ...base, minSize: size(3, 2) })).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() => check({ ...base, maxSize: size(4, 2) })).toThrow('PLUGIN_CONTRIBUTION_INVALID');
  });
});

describe('pooled worker protocol', () => {
  const worker = {
    schemaVersion: '1.1',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    hostVersionRange: '>=1.2.0',
    runtime: 'worker',
    entry: { worker: 'dist/worker.js' },
    permissions,
    contributes: { pages: [{ id: 'main', title: 'Main' }] },
  };
  it('allows Remote UI pages without a browser UI entry', () => {
    validateRemoteWidgetRuntime(worker);
    validateRemoteWidgetRuntime({ ...worker, runtime: 'hybrid' });
  });
  it.each([
    { isolation: 'dedicated' },
    { workerRuntime: undefined },
    { workerRuntime: 'browser' },
    { workerRuntime: 'unknown' },
    { runtime: 'ui' },
    { executionApiVersion: undefined },
    { executionApiVersion: 2 },
    { schemaVersion: '1.0' },
    { hostVersionRange: '>=1.1.0' },
    { hostVersionRange: '>=1.2.0 || >=1.0.0' },
    { entry: { worker: 'dist/worker.html' } },
    { entry: { worker: 'dist/other.js' } },
    { entry: { worker: 'dist/worker.js', ui: 'dist/app.html' } },
    { permissions: [] },
    { contributes: { widgets: [custom] } },
  ])('rejects unsupported or mixed manifests %#', (change) => {
    expect(() => validateRemoteWidgetRuntime({ ...worker, ...change })).toThrow(/PLUGIN_/);
  });
});
