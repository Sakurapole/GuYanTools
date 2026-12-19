import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dialog, ipcMain, nativeImage } from 'electron';
import { writeClipboardImage } from '@/main/clipboard/clipboard_api';
import type { ScreenshotCaptureRequest } from '@/contracts/screenshot';
import { pluginHost } from '@/main/plugin-host';
import { broadcastScreenshotState } from './events';

let registered = false;

export function registerScreenshotIpcHandlers() {
  if (registered) return;
  registered = true;

  ipcMain.handle('screenshot:start-capture', async (_event, input?: ScreenshotCaptureRequest) => {
    return startScreenshotCaptureFromHost(input ?? { mode: 'region' });
  });

  ipcMain.handle('screenshot:cancel-capture', async () => {
    await pluginHost.stopNativeScreenshot('renderer-cancelled');
    broadcastScreenshotState({ state: 'cancelled', message: '截图已取消' });
  });

  ipcMain.handle('screenshot:save-to-clipboard', async (_event, pngBase64: string) => {
    const image = nativeImage.createFromBuffer(Buffer.from(pngBase64, 'base64'));
    if (image.isEmpty()) throw new Error('截图图像解码失败');
    await writeClipboardImage(image.toPNG());
  });

  ipcMain.handle(
    'screenshot:save-to-file',
    async (_event, pngBase64: string, defaultName?: string) => {
      const result = await dialog.showSaveDialog({
        defaultPath: defaultName ?? `screenshot-${Date.now()}.png`,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }],
      });
      if (result.canceled || !result.filePath) return null;
      await fs.writeFile(result.filePath, Buffer.from(pngBase64, 'base64'));
      return { filePath: result.filePath };
    }
  );
}

export async function startScreenshotCaptureFromHost(request: ScreenshotCaptureRequest) {
  const traceId = request.traceId ?? randomUUID();
  console.info('[screenshot][T0] capture request', { traceId, mode: request.mode });
  return pluginHost.startNativeScreenshot({ ...request, traceId });
}
