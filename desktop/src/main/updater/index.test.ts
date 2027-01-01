import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { RequestOptions } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { UpdateInfo } from '@/contracts/updater';

// Exercise the installed GitHub provider and NSIS downloader. Only transport,
// Electron IPC and the final installer launch are replaced.
const { NsisUpdater } = createRequire(import.meta.url)(
  'electron-updater'
) as typeof import('electron-updater');
const root = '/Sakurapole/GuYanTools/releases';
const data = Buffer.from('test installer');
const sha512 = createHash('sha512').update(data).digest('base64');
let temp: string;

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock('electron-updater');
  vi.doUnmock('electron');
  if (temp) await rm(temp, { recursive: true, force: true });
});

async function setup(arch: string, packaged = true) {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  temp = await mkdtemp(path.join(os.tmpdir(), 'guyantools-updater-'));
  const config = path.join(temp, 'app-update.yml');
  await writeFile(config, 'updaterCacheDirName: cache\n');
  await writeFile(path.join(temp, 'updater-auth.json'), '{"encryptedToken":"ignored"}');
  vi.stubGlobal(
    'process',
    Object.create(process, {
      arch: { value: arch },
      platform: { value: 'win32' },
    })
  );
  const updater = new NsisUpdater(null, {
    isPackaged: packaged,
    appUpdateConfigPath: config,
    userDataPath: temp,
    baseCachePath: temp,
    name: 'GuYanTools',
    version: '0.2.1',
    whenReady: async () => {},
    relaunch: vi.fn(),
    quit: vi.fn(),
    onQuit: vi.fn(),
  });
  updater.logger = null;
  updater.disableDifferentialDownload = true;
  const quit = vi.spyOn(updater, 'quitAndInstall').mockImplementation(() => {});
  const manifest = {
    version: '0.2.2',
    files: [{ url: `GuYanTools-0.2.2-setup-${arch}.exe`, sha512 }],
  };
  const request = vi.fn(async (options: RequestOptions) => {
    if (options.path === root + '.atom')
      return '<feed><entry><title>Test</title><link href="https://github.com/Sakurapole/GuYanTools/releases/tag/v0.2.2"/></entry></feed>';
    if (options.path === root + '/latest') return '{"tag_name":"v0.2.2"}';
    return JSON.stringify(manifest);
  });
  const download = vi.fn(async (_url: URL, file: string, _options: RequestOptions) => {
    await writeFile(file, data);
    return file;
  });
  Object.assign(updater, { httpExecutor: { request, download } });
  const handlers = new Map<string, () => Promise<UpdateInfo>>();
  const prepareForQuit = vi.fn();
  vi.doMock('electron', () => ({
    app: { isPackaged: packaged, getVersion: () => '0.2.1' },
    ipcMain: {
      handle: (key: string, handler: () => Promise<UpdateInfo>) => handlers.set(key, handler),
    },
    shell: { openExternal: vi.fn() },
  }));
  vi.doMock('electron-updater', () => ({ autoUpdater: updater }));
  const { setupAutoUpdater } = await import('./index');
  setupAutoUpdater({ prepareForQuit, getMainWindow: () => null });
  const invoke = (name: string) => handlers.get('updater:' + name)!();
  return { invoke, handlers, request, download, manifest, quit, prepareForQuit };
}

it.each([
  ['x64', 'latest.yml'],
  ['arm64', 'latest-arm64.yml'],
])(
  'checks and downloads only the Windows %s installer without authentication',
  async (arch, file) => {
    for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GUYANTOOLS_GITHUB_TOKEN'])
      vi.stubEnv(key, 'unused-test-value');
    const { invoke, request, download, handlers, prepareForQuit, quit } = await setup(arch);
    expect([...handlers.keys()].some((key) => /auth|token/.test(key))).toBe(false);
    expect((await invoke('check')).status).toBe('available');
    expect(request.mock.calls.map(([options]) => options.path)).toEqual([
      root + '.atom',
      root + '/latest',
      root + '/download/v0.2.2/' + file,
    ]);
    for (const [options] of request.mock.calls) {
      expect(options.hostname).toBe('github.com');
      expect(JSON.stringify(options.headers)).not.toMatch(/authorization|unused-test-value/i);
    }
    expect(download).not.toHaveBeenCalled();
    expect((await invoke('download')).status).toBe('downloaded');
    expect(download.mock.calls[0][0].href).toBe(
      `https://github.com${root}/download/v0.2.2/GuYanTools-0.2.2-setup-${arch}.exe`
    );
    expect(JSON.stringify(download.mock.calls[0][2].headers)).not.toMatch(
      /authorization|unused-test-value/i
    );
    expect(quit).not.toHaveBeenCalled();
    await invoke('install');
    expect(prepareForQuit).toHaveBeenCalledOnce();
    expect(quit).toHaveBeenCalledWith(false, true);
  }
);

it.each(['arm64', 'x64'])(
  'blocks a mismatched feed even through direct IPC on %s',
  async (arch) => {
    const { invoke, download, manifest, quit } = await setup(arch);
    expect((await invoke('check')).status).toBe('available');
    manifest.files[0].url = `GuYanTools-0.2.2-setup-${arch === 'arm64' ? 'x64' : 'arm64'}.exe`;
    expect((await invoke('check')).status).toBe('manual');
    await invoke('download');
    expect(download).not.toHaveBeenCalled();
    await expect(invoke('install')).rejects.toThrow('当前没有可安装的更新');
    expect(quit).not.toHaveBeenCalled();
  }
);

it('handles an absent ARM64 channel without requesting x64 or asking for a token', async () => {
  const { invoke, request, download } = await setup('arm64');
  const respond = request.getMockImplementation()!;
  const { HttpError } = createRequire(import.meta.url)('builder-util-runtime');
  request.mockImplementation(async (options) => {
    if (options.path?.endsWith('/latest-arm64.yml')) throw new HttpError(404);
    return respond(options);
  });
  expect(await invoke('check')).toMatchObject({ status: 'manual', error: null });
  expect(request.mock.calls.map(([options]) => options.path)).toEqual([
    root + '.atom',
    root + '/latest',
    root + '/download/v0.2.2/latest-arm64.yml',
  ]);
  await invoke('download');
  expect(download).not.toHaveBeenCalled();
  request.mockImplementation(respond);
  expect((await invoke('check')).status).toBe('available');
});

it('rejects an ambiguous installer list and clears the outdated offer', async () => {
  const { invoke, download, manifest } = await setup('x64');
  manifest.files.push({ url: 'GuYanTools-0.2.2-setup-arm64.exe', sha512 });
  expect((await invoke('check')).status).toBe('manual');
  await invoke('download');
  expect(download).not.toHaveBeenCalled();
});

it('reports a network failure and retries after a scheduled check', async () => {
  const { invoke, request } = await setup('x64');
  request.mockRejectedValueOnce(new Error('offline'));
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.waitFor(async () =>
    expect(await invoke('get-status')).toMatchObject({ status: 'error', error: 'offline' })
  );
  expect((await invoke('check')).status).toBe('available');
});

it('keeps development builds offline', async () => {
  const { invoke, request } = await setup('arm64', false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect((await invoke('check')).status).toBe('unsupported');
  expect(request).not.toHaveBeenCalled();
});
