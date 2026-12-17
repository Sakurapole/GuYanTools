import { describe, expect, it } from 'vitest';
import {
  matchesPluginWhen,
  validateMenuContributions,
  type PluginCommandContext,
} from '../src/context';

const menu = { id: 'enhance', target: 'context', title: 'Enhance', commandId: 'demo.run' };
const ids = new Set([menu.commandId]);
const image: PluginCommandContext = {
  source: 'context',
  workspaceKey: 'work',
  resource: { origin: 'local', kind: 'image', extension: 'png' },
  selection: { count: 1, hasText: false },
};

describe('plugin menu conditions', () => {
  it('accepts legacy menus and only declared commands', () => {
    validateMenuContributions(undefined, ids);
    validateMenuContributions([menu, { ...menu, id: 'app', target: 'app' }], ids);
    expect(matchesPluginWhen(undefined, image)).toBe(true);
    for (const entries of [
      null,
      {},
      [null],
      [menu, menu],
      ...[
        { id: '' },
        { id: '../foo' },
        { title: ' ' },
        { target: 'file' },
        { commandId: 'other' },
        { input: 'path' },
        { target: 'app', input: 'text' },
      ].map((patch) => [{ ...menu, ...patch }]),
    ]) {
      expect(() => validateMenuContributions(entries, ids)).toThrow(/PLUGIN_CONTRIBUTION_INVALID/);
    }
  });
  it('parses constants, comparisons, grouping and precedence', () => {
    const when =
      'source == \x27context\x27 && (resource.kind == "video" || resource.extension == "png") && !selection.hasText && selection.count >= 1';
    validateMenuContributions([{ ...menu, when, input: 'file' }], ids);
    expect(matchesPluginWhen(when, image)).toBe(true);
    expect(matchesPluginWhen('workspaceKey === "work" || false && false', image)).toBe(true);
    expect(matchesPluginWhen('!(true || false) && selection.count < 2', image)).toBe(false);
    expect(matchesPluginWhen('resource.origin != "ftp" && selection.count <= 1', image)).toBe(true);
    expect(
      matchesPluginWhen('widget.widgetId == "player" && widget.instanceId == "one"', {
        source: 'context',
        widget: { widgetId: 'player', instanceId: 'one' },
      })
    ).toBe(true);
  });
  it('never inverts absent values into a match', () => {
    for (const when of [
      '!widget.instanceId',
      'widget.pluginId != "demo"',
      'true || widget.widgetId',
      '!selection.hasText',
      'resource.kind !== "image"',
    ]) {
      expect(matchesPluginWhen(when, { source: 'app' })).toBe(false);
    }
  });
  it('rejects invalid expressions both at install and at runtime', () => {
    for (const when of [
      null,
      42,
      '',
      '   ',
      'source = 1',
      'true || unknown',
      'constructor',
      'resource.__proto__',
      'selection.text',
      'resource.path',
      'source.foo()',
      'source[0]',
      'selection.count > 1.5',
      'true;true',
      'source == source',
      '!(true',
      '!'.repeat(200) + 'true',
      'true'.padStart(520),
    ]) {
      expect(() => validateMenuContributions([{ ...menu, when }], ids)).toThrow(/menus.when/);
      expect(matchesPluginWhen(when as string, image)).toBe(false);
    }
  });
});
