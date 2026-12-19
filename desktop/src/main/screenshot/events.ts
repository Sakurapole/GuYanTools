import { BrowserWindow } from 'electron';
import type { ScreenshotRecognitionResult, ScreenshotSessionStateEvent } from '@/contracts/screenshot';

export function broadcastScreenshotState(event: ScreenshotSessionStateEvent) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('screenshot:capture-state', event);
  }
}

export function broadcastScreenshotResult(result: ScreenshotRecognitionResult) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('screenshot:capture-result', result);
  }
}
