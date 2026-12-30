import {
  ipcMain,
  nativeImage,
  screen,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from 'electron';
import type { HomeWallpaperSelection } from '@/contracts/home_wallpaper';
import { HomeWallpaperService } from './service';

export function registerHomeWallpaper(mainWindow: BrowserWindow) {
  const contents = mainWindow.webContents;
  const requireMain = (event: IpcMainInvokeEvent) => {
    if (
      contents.isDestroyed() ||
      event.sender !== contents ||
      !event.senderFrame ||
      event.senderFrame !== contents.mainFrame
    )
      throw new Error('仅限主窗口使用首页壁纸');
  };
  const refresh = (lease: string) => {
    if (!contents.isDestroyed()) contents.send('home-wallpaper:refresh', lease);
  };
  const service = new HomeWallpaperService(refresh);
  ipcMain.handle('home-wallpaper:list', async (event) => {
    requireMain(event);
    const library = await service.list();
    // Config files may retain entries for disconnected displays.
    const count = screen.getAllDisplays().length;
    return { ...library, monitors: library.monitors.filter((m) => Number(m.id.slice(7)) < count) };
  });
  ipcMain.handle('home-wallpaper:thumbnail', async (event, id: string) => {
    requireMain(event);
    const bytes = await service.thumbnail(id);
    if (!bytes) return;
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return;
    const resized = image.resize({ width: 320, quality: 'good' });
    return 'data:image/jpeg;base64,' + resized.toJPEG(80).toString('base64');
  });
  ipcMain.handle('home-wallpaper:start', (event, lease: string, source: HomeWallpaperSelection) => {
    requireMain(event);
    return service.start(lease, source);
  });
  ipcMain.handle('home-wallpaper:stop', (event, lease: string) => {
    requireMain(event);
    if (typeof lease === 'string') return service.stop(lease);
  });

  const release = () => {
    void service.stop();
  };
  contents.on('render-process-gone', release);
  contents.on('did-start-navigation', (_, _url, inPlace, isMainFrame) => {
    if (!inPlace && isMainFrame) release();
  });
  contents.once('destroyed', release);
  mainWindow.once('closed', () => {
    for (const action of ['list', 'thumbnail', 'start', 'stop'])
      ipcMain.removeHandler('home-wallpaper:' + action);
    void service.dispose();
  });
  return service;
}
