import { app, BrowserWindow, dialog, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { writeFile, lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  SPLASH_PROJECT_MAX_BYTES,
  type MotionProjectRequest,
  type MotionProjectResult,
} from '../../contracts/splash';
import type { PluginSplashAnimationSourceDescriptor } from '@/contracts/plugin_host';
import { getSandboxedPluginWebPreferences, securePluginWebContents } from './runtime_security';
import { SplashProjectStore } from './splash_project_store';

type Source = PluginSplashAnimationSourceDescriptor;

export function splashPagePreferences(source: Source) {
  const prefs = getSandboxedPluginWebPreferences(
    path.join(__dirname, 'preload-splash.js'),
    source.pluginId,
    '__splash__'
  );
  if (source.editable) prefs.additionalArguments.push('--guyantools-splash-project=player');
  return prefs;
}

// Samples are data, never scripts. Restrict even the trusted renderer to one package-local
// name and two media formats. A symlink or a moved package cannot redirect an open handle.
export async function readMotionSample(rootPath: string, id: string, type: 'image' | 'video') {
  try {
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9_-]{1,48}$/.test(id) ||
      !['image', 'video'].includes(type)
    )
      throw new Error();
    const root = await realpath(rootPath);
    const file = path.join(root, 'dist', 'assets', id + (type === 'video' ? '.mp4' : '.png'));
    if ((await realpath(file)) !== file) throw new Error();
    const stat = await lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > SPLASH_PROJECT_MAX_BYTES)
      throw new Error();
    const handle = await open(file, 'r');
    try {
      const actual = await handle.stat();
      if (
        actual.ino !== stat.ino ||
        actual.dev !== stat.dev ||
        actual.size !== stat.size ||
        (await realpath(file)) !== file
      )
        throw new Error();
      const bytes = Buffer.alloc(stat.size);
      if ((await handle.read(bytes, 0, stat.size, 0)).bytesRead !== stat.size) throw new Error();
      return bytes;
    } finally {
      await handle.close();
    }
  } catch {
    throw new Error('无法读取动画素材。');
  }
}

export function bindSplashPage(contents: WebContents, source: Source) {
  securePluginWebContents(contents, source.rootPath, null);
  if (!source.editable) return;
  const store = new SplashProjectStore(app.getPath('userData'), source.pluginId, source.id);
  const entry = pathToFileURL(source.entryPath);
  entry.searchParams.set('guyantoolsSplash', '1');
  function requireEntry(event: IpcMainInvokeEvent) {
    if (
      contents.isDestroyed() ||
      event.sender !== contents ||
      event.senderFrame !== contents.mainFrame ||
      event.senderFrame.url !== entry.href
    )
      throw new Error('Invalid splash project sender');
  }
  contents.ipc.handle('splash:read-project', async (event) => {
    requireEntry(event);
    return store.read().catch(() => {
      throw new Error('无法读取启动动画作品。');
    });
  });
  contents.ipc.handle('splash:read-sample', (event, id, type) => {
    requireEntry(event);
    return readMotionSample(source.rootPath, id, type);
  });
}

const pending = new Set<string>();

// All writes belong to the current Remote UI page session. Neither paths nor binary
// media are exposed to the plugin's worker. Recheck ownership after asynchronous I/O.
export async function accessMotionProject(
  hostId: number,
  source: Source,
  request: MotionProjectRequest,
  active: () => boolean
): Promise<MotionProjectResult> {
  const store = new SplashProjectStore(app.getPath('userData'), source.pluginId, source.id);
  if (!active()) throw new Error('启动动画编辑会话已关闭。');
  if (request.action === 'read' || request.action === 'sample') {
    const result = await (
      request.action === 'read'
        ? store.read()
        : readMotionSample(source.rootPath, request.id, request.type)
    ).catch(() => {
      throw new Error('无法读取动画作品或素材。');
    });
    if (!active()) throw new Error('启动动画编辑会话已关闭。');
    return result;
  }
  if (
    (request.action !== 'save' && request.action !== 'export') ||
    !(request.bytes instanceof Uint8Array) ||
    !request.bytes.length ||
    request.bytes.length > SPLASH_PROJECT_MAX_BYTES ||
    pending.has(source.id)
  )
    throw new Error('作品过大、无效或正在写入。');
  pending.add(source.id);
  try {
    if (request.action === 'save') {
      await store.save(request.bytes, active).catch(() => {
        throw new Error('作品未保存，原作品未被替换。');
      });
      return true;
    }
    const parent = BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.webContents.id === hostId
    );
    const { name, bytes } = request;
    if (
      !parent ||
      typeof name !== 'string' ||
      name.length > 260 ||
      /[<>:"/\\|?*]|\p{Cc}|\p{Cf}/u.test(name) ||
      !/^.+\.(?:png|html|mp4|webm)$/i.test(name)
    )
      throw new Error('无效的导出请求。');
    const ext = path.extname(name).toLowerCase();
    const choice = await dialog.showSaveDialog(parent, {
      title: '导出启动动画 · ' + source.pluginName,
      defaultPath: name,
      filters: [{ name: ext.slice(1).toUpperCase(), extensions: [ext.slice(1)] }],
    });
    if (choice.canceled || !choice.filePath) return false;
    if (!active() || path.extname(choice.filePath).toLowerCase() !== ext)
      throw new Error('编辑会话已关闭或文件格式不匹配。');
    await writeFile(choice.filePath, bytes).catch(() => {
      throw new Error('无法写入所选文件。');
    });
    return true;
  } finally {
    pending.delete(source.id);
  }
}
