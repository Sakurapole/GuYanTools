import {
  app,
  dialog,
  ipcMain,
  safeStorage,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from 'electron';
import { JsCreativeStore, inspectCreativeImage } from '@guyantools/core';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { AI_WORKBENCH_CHANNELS as channel, type AiWorkbenchApi } from '@/contracts/ai_workbench';
import { AiWorkbench } from './workbench';
import {
  identifier,
  imageDraftSchema,
  importSchema,
  postSchema,
  prefsSchema,
  publicError,
  serviceSchema,
  servicesSchema,
  topicSchema,
  WorkbenchError,
} from './validation';

function approvedFrame(url: string) {
  try {
    const actual = new URL(url);
    const expected = MAIN_WINDOW_VITE_DEV_SERVER_URL
      ? new URL('/index.html', MAIN_WINDOW_VITE_DEV_SERVER_URL)
      : pathToFileURL(path.join(__dirname, '../renderer', MAIN_WINDOW_VITE_NAME, 'index.html'));
    return (
      expected.protocol === actual.protocol &&
      expected.host === actual.host &&
      expected.pathname === actual.pathname
    );
  } catch {
    return false;
  }
}

export function registerAiWorkbench(getWindow: () => BrowserWindow | null) {
  let owner: Electron.WebContents | undefined;
  let instance: Promise<AiWorkbench> | undefined;
  let closing = false;
  function forget() {
    const old = instance;
    owner?.removeListener('destroyed', forget);
    owner?.removeListener('render-process-gone', forget);
    owner = undefined;
    instance = undefined;
    void old?.then(
      (w) => w.dispose(),
      (): void => {}
    );
  }
  async function create(contents: Electron.WebContents) {
    if (!JsCreativeStore || !inspectCreativeImage)
      throw new WorkbenchError('缺少 AI 工作台的原生模块，请重新构建桌面核心。');
    const root = path.join(app.getPath('userData'), 'ai-workbench');
    await fs.mkdir(root, { recursive: true });
    const db = new JsCreativeStore(path.join(root, 'creative.sqlite3'));
    return new AiWorkbench(
      {
        db,
        files: path.join(root, 'art'),
        inspect: inspectCreativeImage,
        cipher: {
          available: async () =>
            (await safeStorage.isAsyncEncryptionAvailable()) &&
            (process.platform !== 'linux' ||
              safeStorage.getSelectedStorageBackend() !== 'basic_text'),
          seal: (key) => safeStorage.encryptStringAsync(key),
          unseal: async (bytes) => (await safeStorage.decryptStringAsync(bytes)).result,
        },
      },
      (url, init) => fetch(url, init),
      (event) => {
        if (owner === contents && !contents.isDestroyed() && approvedFrame(contents.getURL()))
          contents.send(channel.onEvent, event);
      }
    );
  }
  function resolve(event: IpcMainInvokeEvent) {
    const win = getWindow();
    if (
      closing ||
      !win ||
      win.isDestroyed() ||
      event.sender !== win.webContents ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      !approvedFrame(event.senderFrame.url)
    )
      throw new WorkbenchError('仅主窗口可使用 AI 工作台。');
    if (owner !== event.sender) {
      forget();
      owner = event.sender;
      owner.once('destroyed', forget);
      owner.once('render-process-gone', forget);
    }
    instance ??= create(event.sender).catch((e) => {
      instance = undefined;
      throw e;
    });
    return instance;
  }
  type Actions = Omit<AiWorkbenchApi, 'onEvent'>;
  function bind<K extends keyof Actions>(
    key: K,
    fn: (
      service: AiWorkbench,
      ...args: Parameters<Actions[K]>
    ) => Awaited<ReturnType<Actions[K]>> | ReturnType<Actions[K]>
  ) {
    ipcMain.handle(channel[key], async (event, ...args: Parameters<Actions[K]>) => {
      try {
        return await fn(await resolve(event), ...args);
      } catch (error) {
        throw new Error(publicError(error));
      }
    });
  }
  bind('open', (s) => s.open());
  bind('saveProviders', (s, data) => s.saveProviders(servicesSchema.parse(data)));
  bind('probe', (s, data) => s.probe(serviceSchema.parse(data)));
  bind('saveTopic', (s, data) => s.saveTopic(topicSchema.parse(data)));
  bind('removeTopic', (s, id) => s.removeTopic(identifier.parse(id)));
  bind('removeCreation', (s, id) => s.removeCreation(identifier.parse(id)));
  bind('savePreferences', (s, prefs) => s.savePreferences(prefsSchema.parse(prefs)));
  bind('like', (s, id, value) => s.like(identifier.parse(id), z.boolean().parse(value)));
  bind('send', (s, data) => s.send(postSchema.parse(data)));
  bind('generate', (s, data) => s.generate(imageDraftSchema.parse(data)));
  bind('stop', (s, id) => s.stop(identifier.parse(id)));
  bind('importImage', (s, input) => s.importImage(importSchema.parse(input)));
  bind('readImage', (s, id, thumb) =>
    s.files.dataUrl(identifier.parse(id), z.boolean().parse(thumb))
  );
  bind('exportImage', async (s, id) => {
    const asset = s.files.get(identifier.parse(id)),
      win = getWindow();
    if (!win || win.isDestroyed()) return false;
    const ext = asset.mime === 'image/jpeg' ? 'jpg' : asset.mime.slice(6);
    const selected = await dialog.showSaveDialog(win, {
      title: '保存原图',
      defaultPath: asset.name,
      filters: [{ name: '图像', extensions: [ext] }],
    });
    if (selected.canceled || !selected.filePath) return false;
    if (!selected.filePath.toLowerCase().endsWith('.' + ext))
      throw new WorkbenchError('请使用与原图格式相同的文件扩展名。');
    await fs.writeFile(selected.filePath, await s.files.read(id));
    return true;
  });
  return async () => {
    closing = true;
    const workbench = await instance?.catch((): undefined => undefined);
    workbench?.dispose();
    owner?.removeListener('destroyed', forget);
    owner?.removeListener('render-process-gone', forget);
    instance = undefined;
    owner = undefined;
  };
}
