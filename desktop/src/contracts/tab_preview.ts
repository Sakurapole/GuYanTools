import type { AppTheme } from './app_config';

export interface TabPreviewApi {
  /** 捕获页面切换器用的 JPEG 缩略图。亚克力和液态玻璃模式传入当前主题，以合成透明区域。 */
  captureWindow: (acrylicTheme?: AppTheme) => Promise<string | null>;
}

declare global {
  interface Window {
    tabPreviewApi?: TabPreviewApi;
  }
}
