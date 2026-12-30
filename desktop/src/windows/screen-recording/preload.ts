import { contextBridge, ipcRenderer } from 'electron';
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
};

contextBridge.exposeInMainWorld('screenRecording', api);
