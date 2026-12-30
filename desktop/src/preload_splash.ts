import { contextBridge, ipcRenderer } from 'electron';
import { SPLASH_PROJECT_MAX_BYTES } from './contracts/splash';
import type {
  SplashAnimationCatalogPayload,
  SplashApi,
  SplashProjectApi,
  SplashStartupProgressPayload,
} from '@/contracts/splash';

const splashApi: SplashApi = {
  getProgress: () => ipcRenderer.invoke('splash:get-progress'),
  onProgress: (listener: (payload: SplashStartupProgressPayload) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: SplashStartupProgressPayload) =>
      listener(payload);
    ipcRenderer.on('splash:progress', wrapped);
    return () => ipcRenderer.removeListener('splash:progress', wrapped);
  },
  enterApp: () => ipcRenderer.send('splash:enter-app'),
  onStartExit: (listener: () => void) => {
    const wrapped = () => listener();
    ipcRenderer.on('splash:start-exit', wrapped);
    return () => ipcRenderer.removeListener('splash:start-exit', wrapped);
  },
  notifyExitFinished: () => ipcRenderer.send('splash:exit-finished'),
  reportMainRendererProgress: () => undefined,
  notifyMainRendererReady: () => undefined,
  getAnimationCatalog: () => ipcRenderer.invoke('splash:get-animation-catalog'),
  onAnimationCatalog: (listener: (payload: SplashAnimationCatalogPayload) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: SplashAnimationCatalogPayload) =>
      listener(payload);
    ipcRenderer.on('splash:animation-catalog', wrapped);
    return () => ipcRenderer.removeListener('splash:animation-catalog', wrapped);
  },
};

contextBridge.exposeInMainWorld('splashApi', splashApi);
if (process.argv.includes('--guyantools-splash-project=player')) {
  const project: SplashProjectApi = {
    maxBytes: SPLASH_PROJECT_MAX_BYTES,
    read: () => ipcRenderer.invoke('splash:read-project'),
    sample: (id, type) => ipcRenderer.invoke('splash:read-sample', id, type),
  };
  contextBridge.exposeInMainWorld('splashProjectApi', project);
}
