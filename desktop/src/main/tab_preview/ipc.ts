import { ipcMain, nativeImage, type NativeImage } from 'electron';
import type { AppTheme } from '@/contracts/app_config';
import { windowBackground } from '../windows/window_appearance';

const THUMB_MAX_WIDTH = 360;
const JPEG_QUALITY = 55;

let registered = false;

function compositeAcrylicThumbnail(image: NativeImage, theme: AppTheme): NativeImage {
  const background = Number.parseInt(windowBackground(theme, 'normal').slice(1), 16);
  const blue = background & 0xff;
  const green = (background >> 8) & 0xff;
  const red = (background >> 16) & 0xff;
  const bitmap = image.toBitmap();
  let hasTransparency = false;

  // capturePage excludes the native acrylic. Its bitmap stores premultiplied BGRA.
  for (let offset = 0; offset < bitmap.length; offset += 4) {
    const alpha = bitmap[offset + 3];
    if (alpha === 255) continue;
    const backgroundWeight = 1 - alpha / 255;
    bitmap[offset] += Math.round(blue * backgroundWeight);
    bitmap[offset + 1] += Math.round(green * backgroundWeight);
    bitmap[offset + 2] += Math.round(red * backgroundWeight);
    bitmap[offset + 3] = 255;
    hasTransparency = true;
  }

  return hasTransparency ? nativeImage.createFromBitmap(bitmap, image.getSize()) : image;
}

/**
 * Tab 预览截图走 Electron capturePage，避免 renderer 侧 html2canvas
 * 遍历复杂首页 DOM（背景视频、base64 图、多 widget）导致主线程长时间卡死。
 */
export function registerTabPreviewIpcHandlers() {
  if (registered) return;
  registered = true;

  ipcMain.handle('tab-preview:capture-window', async (event, acrylicTheme: unknown) => {
    try {
      const image = await event.sender.capturePage();
      if (image.isEmpty()) {
        return null;
      }

      const { width, height } = image.getSize();
      if (width <= 0 || height <= 0) {
        return null;
      }

      const scale = Math.min(1, THUMB_MAX_WIDTH / width);
      const thumb =
        scale < 1
          ? image.resize({
              width: Math.max(1, Math.round(width * scale)),
              height: Math.max(1, Math.round(height * scale)),
              quality: 'good',
            })
          : image;

      const output =
        acrylicTheme === 'light' || acrylicTheme === 'dark'
          ? compositeAcrylicThumbnail(thumb, acrylicTheme)
          : thumb;
      return `data:image/jpeg;base64,${output.toJPEG(JPEG_QUALITY).toString('base64')}`;
    } catch (error) {
      console.warn('[tab-preview] captureWindow failed:', error);
      return null;
    }
  });
}
