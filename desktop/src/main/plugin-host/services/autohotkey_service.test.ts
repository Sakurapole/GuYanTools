import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import fs from 'fs-extra';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoHotkeyService } from './autohotkey_service';

const { spawn, execFile } = vi.hoisted(() => ({ spawn: vi.fn(), execFile: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn, execFile }));

const owner = { pluginId: 'demo.clock', runtimeId: 11 };
const input = { scriptId: 'clock' };
const bytes = Buffer.from('#Requires AutoHotkey v2.0\nPersistent\n');
const script = {
  path: 'scripts/clock.ahk',
  sha256: createHash('sha256').update(bytes).digest('hex'),
};

function processStub(pid: number) {
  const child = Object.assign(new EventEmitter(), {
    pid,
    killed: false,
    exitCode: null,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(() => {
      child.killed = true;
      queueMicrotask(() => child.emit('exit', null, 'SIGTERM'));
      return true;
    }),
  });
  queueMicrotask(() => child.emit('spawn'));
  return child;
}

describe('AutoHotkeyService', () => {
  let root: string;
  let file: string;
  const pick = vi.fn<() => Promise<string | null>>();
  const log = vi.fn();
  function create(candidates = [file], supported = true) {
    return new AutoHotkeyService(
      path.join(root, 'config'),
      (pluginId) => ({
        manifest: {
          id: pluginId,
          schemaVersion: '1.1',
          name: pluginId,
          displayName: 'Clock',
          description: 'Clock fixture',
          version: '1.0.0',
          pluginApiVersion: '1.0.0',
          hostVersionRange: '>=1.2.0',
          trustLevel: 'sandboxed',
          runtime: 'worker',
          workerRuntime: 'pooled',
          executionApiVersion: 1,
          entry: { worker: 'dist/worker.js' },
          permissions: ['autohotkey.execute'],
          autoHotkey: { scripts: { clock: script } },
          capabilities: [],
          contributes: {},
        },
        packageRoot: root,
      }),
      pick,
      log,
      candidates,
      supported
    );
  }

  beforeEach(async () => {
    vi.resetAllMocks();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-ahk-test-'));
    file = path.join(root, 'AutoHotkey64.exe');
    await fs.outputFile(file, 'fixture');
    await fs.outputFile(path.join(root, script.path), bytes);
    execFile.mockImplementation((_exe, _args, _options, done) => {
      const stdin = new PassThrough();
      stdin.once('finish', () => done(null, '', ''));
      return { stdin };
    });
    spawn.mockImplementation(() => processStub(42));
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  it('reports missing or unsupported interpreters without running any process', async () => {
    for (const service of [create([], true), create([file], false)]) {
      expect((await service.getStatus(owner)).available).toBe(false);
      await expect(service.start(owner, input)).rejects.toMatchObject({ code: 'TOOL_UNAVAILABLE' });
    }
    expect(execFile).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('validates the picker result and persists only for the selecting plugin', async () => {
    const service = create([]);
    const other = path.join(root, 'unrelated.exe');
    await fs.outputFile(other, 'fixture');
    pick.mockResolvedValueOnce(other).mockResolvedValueOnce(file).mockResolvedValueOnce(null);
    await expect(service.pickInterpreter(owner)).rejects.toThrow('INTERPRETER_INVALID');
    expect(execFile).not.toHaveBeenCalled();
    const status = await service.pickInterpreter(owner);
    expect(status).toEqual({
      available: true,
      configured: true,
      supported: true,
      name: 'AutoHotkey64.exe',
      running: [],
    });
    expect(await create([]).pickInterpreter(owner)).toEqual(status);
    expect((await service.getStatus({ pluginId: 'other', runtimeId: 12 })).available).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('does not apply a picker result returned after revocation', async () => {
    pick.mockResolvedValue(file);
    const service = create([]);
    const pending = service.pickInterpreter(owner);
    service.stopPlugin(owner.pluginId);
    await expect(pending).rejects.toMatchObject({ code: 'STALE_CONTEXT' });
    expect((await service.getStatus(owner)).configured).toBe(false);
    expect(execFile).not.toHaveBeenCalled();
  });

  it('denies raw scripts, executable overrides, unknown IDs and invalid arguments', async () => {
    const service = create();
    for (const request of [
      { scriptId: 'toString' },
      { scriptId: script.path },
      { ...input, script: 'code' },
      { ...input, executable: file },
      { ...input, args: [123] },
      { ...input, args: ['bad\0arg'] },
      { ...input, args: Array(33).fill('x') },
      { ...input, args: ['x'.repeat(8193)] },
    ])
      await expect(service.start(owner, request as typeof input)).rejects.toMatchObject({
        code: 'INVALID_INPUT',
      });
    expect(execFile).not.toHaveBeenCalled();
  });

  it('rechecks the hash and denies linked parents even with matching script bytes', async () => {
    const service = create();
    await fs.writeFile(path.join(root, script.path), 'modified');
    await expect(service.start(owner, input)).rejects.toThrow('INTEGRITY_FAILED');
    const scripts = path.join(root, 'scripts');
    const linked = path.join(root, 'linked');
    await fs.rename(scripts, linked);
    await fs.writeFile(path.join(linked, 'clock.ahk'), bytes);
    await fs.symlink(linked, scripts, 'junction');
    await expect(service.start(owner, input)).rejects.toThrow('INTEGRITY_FAILED');
    expect(execFile).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('sends the verified bytes via stdin with all arguments after the script operand', async () => {
    const service = create();
    const args = ['你好', '/include', 'a b', '&& echo'];
    await service.start(owner, { ...input, args });
    const child = spawn.mock.results[0].value;
    expect(child.stdin.read()).toEqual(bytes);
    expect(spawn).toHaveBeenCalledWith(
      file,
      ['/ErrorStdOut=UTF-8', '/CP65001', '*', ...args],
      expect.objectContaining({ shell: false, windowsHide: true, cwd: path.join(root, 'scripts') })
    );
    expect(service.listProcesses()).toEqual([{ pluginId: owner.pluginId, pid: 42 }]);
    expect((await service.getStatus(owner)).running).toEqual(['clock']);
    child.stderr.write('错误\n');
    expect(log).toHaveBeenCalledWith(owner.pluginId, 'error', '[clock] 错误');
    child.emit('exit', 0);
    expect(service.listProcesses()).toEqual([]);
    expect((await service.getStatus(owner)).running).toEqual([]);
    await service.stop(owner, 'clock');
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('reserves IDs before I/O, isolates owners, and releases hotkeys before restart', async () => {
    const service = create();
    const first = service.start(owner, input);
    await expect(service.start(owner, input)).rejects.toMatchObject({ code: 'RUNTIME_BUSY' });
    await first;
    for (const stranger of [
      { ...owner, runtimeId: 12 },
      { ...owner, pluginId: 'other' },
    ]) {
      expect((await service.getStatus(stranger)).running).toEqual([]);
      await service.stop(stranger, 'clock');
    }
    expect(service.listProcesses()).toHaveLength(1);
    await service.stop(owner, 'clock');
    await service.start(owner, input);
    await service.stop(owner, 'clock');
    expect(service.listProcesses()).toEqual([]);
    for (const result of spawn.mock.results) expect(result.value.kill).toHaveBeenCalledOnce();
  });

  it('cancels a launch while validation is still pending', async () => {
    const service = create();
    let finish!: () => void;
    execFile.mockImplementationOnce((_exe, _args, _options, done) => {
      finish = () => done(null, '', '');
      return { stdin: new PassThrough() };
    });
    const pending = service.start(owner, input);
    await vi.waitFor(() => expect(execFile).toHaveBeenCalledOnce());
    await service.stop(owner, 'clock');
    finish();
    await expect(pending).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('releases the slot on syntax errors and spawn failures', async () => {
    const service = create();
    execFile.mockImplementationOnce((_exe, _args, _options, done) => {
      done(new Error('invalid'), '', 'syntax error');
      return {};
    });
    await expect(service.start(owner, input)).rejects.toThrow('VALIDATION_FAILED');
    expect(log).toHaveBeenCalledWith(owner.pluginId, 'error', 'syntax error');
    expect(spawn).not.toHaveBeenCalled();
    spawn.mockImplementationOnce(() => {
      const failed = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      });
      queueMicrotask(() => failed.emit('error', new Error('spawn failed')));
      return failed;
    });
    await expect(service.start(owner, input)).rejects.toThrow('START_FAILED');
    await service.start(owner, input);
    await service.stop(owner, 'clock');
  });

  it.each(['runtime', 'plugin', 'all'])(
    'cancels pending and active scripts on %s teardown',
    async (scope) => {
      const service = create();
      const teardown = () => {
        if (scope === 'runtime') service.stopRuntime(owner.runtimeId);
        if (scope === 'plugin') service.stopPlugin(owner.pluginId);
        if (scope === 'all') service.stopAll();
      };
      const pending = service.start(owner, input);
      teardown();
      await expect(pending).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
      expect(spawn).not.toHaveBeenCalled();
      await service.start(owner, input);
      teardown();
      expect(spawn.mock.results[0].value.kill).toHaveBeenCalledOnce();
      expect((await service.getStatus(owner)).running).toEqual([]);
    }
  );
});
