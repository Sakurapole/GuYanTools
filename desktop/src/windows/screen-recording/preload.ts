import { contextBridge, ipcRenderer } from 'electron';
import type { AppConfig } from '@/contracts/app_config';
import {
  SCREEN_RECORDING_CHANNELS as channels,
  type ScreenRecordingApi,
} from '@/contracts/screen_recording';

const api: ScreenRecordingApi = {
  setup: () => ipcRenderer.invoke(channels.setup),
  toolbarReady: () => ipcRenderer.send(channels.toolbarReady),
  preview: () => ipcRenderer.invoke(channels.preview),
  onDisplayChanged(listener) {
    const notify = () => listener();
    ipcRenderer.on(channels.displayChanged, notify);
    return () => ipcRenderer.removeListener(channels.displayChanged, notify);
  },
  onAppearanceChanged(listener) {
    const notify = (_event: Electron.IpcRendererEvent, { appearance }: AppConfig) =>
      listener({ theme: appearance.theme, surfaceMode: appearance.surfaceMode });
    ipcRenderer.on('app-config:changed', notify);
    return () => ipcRenderer.removeListener('app-config:changed', notify);
  },
};

contextBridge.exposeInMainWorld('screenRecording', api);
