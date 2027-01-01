import { describe, expect, it, vi } from 'vitest';
import {
  AUTOHOTKEY_SCRIPT_LIMIT,
  createPluginApi,
  createPluginMock,
  validateAutoHotkey,
  validateAutoHotkeySource,
} from '../src';

const script = { path: 'scripts/hotkeys/clock.ahk', sha256: 'a'.repeat(64) };
const manifest = {
  runtime: 'worker',
  workerRuntime: 'pooled',
  executionApiVersion: 1,
  permissions: ['autohotkey.execute'],
  autoHotkey: { scripts: { clock: script } },
};

describe('AutoHotkey SDK', () => {
  it('binds v2 scripts and approval to the pooled worker contract', () => {
    expect(() => validateAutoHotkey({})).not.toThrow();
    expect(() => validateAutoHotkey(manifest)).not.toThrow();
    for (const change of [
      { permissions: ['process.execute'] },
      { runtime: 'native-ui' },
      { executionApiVersion: 2 },
      { workerRuntime: 'utility' },
      { autoHotkey: undefined },
      { autoHotkey: { ...manifest.autoHotkey, executable: 'override.exe' } },
      { autoHotkey: { scripts: {} } },
      { autoHotkey: { scripts: { bad: { ...script, source: 'code' } } } },
      { autoHotkey: { scripts: { bad: { ...script, sha256: 'invalid' } } } },
      { autoHotkey: { scripts: { 'bad id': script } } },
      {
        autoHotkey: { scripts: { a: script, b: { ...script, path: 'scripts/hotkeys/Clock.ahk' } } },
      },
    ])
      expect(() => validateAutoHotkey({ ...manifest, ...change })).toThrow('PLUGIN_AUTOHOTKEY');
  });

  it.each([
    '../outside.ahk',
    'C:\\clock.ahk',
    'scripts/../clock.ahk',
    'scripts/a/./b.ahk',
    'scripts\\clock.ahk',
    'scripts/a.ahk:foo.ahk',
    'scripts/CON.ahk',
    'scripts/Aux/x.ahk',
    'scripts/clock.exe',
    'scripts/clock.ahk\0',
    'scripts/x/.hidden.ahk',
  ])('rejects unsafe or non-script paths (%s)', (path) => {
    expect(() =>
      validateAutoHotkey({
        ...manifest,
        autoHotkey: { scripts: { clock: { ...script, path } } },
      })
    ).toThrow('PLUGIN_AUTOHOTKEY_INVALID');
  });

  it('accepts UTF-8 with a BOM but rejects empty, binary and oversized scripts', () => {
    const encode = (s: string) => new TextEncoder().encode(s);
    expect(() => validateAutoHotkeySource(encode('\uFEFF; 中文\nExitApp'))).not.toThrow();
    for (const value of [
      encode(' '),
      encode('\0'),
      Uint8Array.of(255),
      new Uint8Array(AUTOHOTKEY_SCRIPT_LIMIT + 1),
    ])
      expect(() => validateAutoHotkeySource(value)).toThrow('PLUGIN_AUTOHOTKEY');
  });

  it('forwards only the requested operation, script ID and positional arguments', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { autoHotkey } = createPluginApi(invoke);
    await autoHotkey.getStatus();
    await autoHotkey.pickInterpreter();
    const input = { scriptId: 'clock', args: ['中文', '/Validate'] };
    await autoHotkey.start(input);
    await autoHotkey.stop('clock');
    expect(invoke.mock.calls).toEqual([
      ['plugin-runtime:autohotkey:status'],
      ['plugin-runtime:autohotkey:pick-interpreter'],
      ['plugin-runtime:autohotkey:start', input],
      ['plugin-runtime:autohotkey:stop', 'clock'],
    ]);
  });

  it('keeps the offline mock from granting process or picker access implicitly', async () => {
    const denied = createPluginMock({ permissions: ['process.execute', 'system.dialog'] });
    await expect(denied.api.autoHotkey.start({ scriptId: 'clock' })).rejects.toThrow('DENIED');
    const allowed = createPluginMock({ permissions: ['autohotkey.execute'] });
    await expect(allowed.api.autoHotkey.pickInterpreter()).rejects.toThrow('DENIED');
    await expect(allowed.api.autoHotkey.getStatus()).rejects.toThrow('MOCK_UNSUPPORTED');
  });
});
