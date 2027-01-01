import { ipcRenderer } from 'electron';
import {
  AI_WORKBENCH_CHANNELS as c,
  type AiEvent,
  type AiWorkbenchApi,
} from './contracts/ai_workbench';

export const aiWorkbenchApi: AiWorkbenchApi = {
  open: () => ipcRenderer.invoke(c.open),
  saveProviders: (profiles) => ipcRenderer.invoke(c.saveProviders, profiles),
  probe: (input) => ipcRenderer.invoke(c.probe, input),
  saveTopic: (topic) => ipcRenderer.invoke(c.saveTopic, topic),
  removeTopic: (id) => ipcRenderer.invoke(c.removeTopic, id),
  removeCreation: (id) => ipcRenderer.invoke(c.removeCreation, id),
  savePreferences: (prefs) => ipcRenderer.invoke(c.savePreferences, prefs),
  like: (id, value) => ipcRenderer.invoke(c.like, id, value),
  send: (post) => ipcRenderer.invoke(c.send, post),
  generate: (draft) => ipcRenderer.invoke(c.generate, draft),
  stop: (id) => ipcRenderer.invoke(c.stop, id),
  importImage: (input) => ipcRenderer.invoke(c.importImage, input),
  readImage: (id, thumb) => ipcRenderer.invoke(c.readImage, id, thumb),
  exportImage: (id) => ipcRenderer.invoke(c.exportImage, id),
  onEvent(callback) {
    const listener = (_event: Electron.IpcRendererEvent, update: AiEvent) => callback(update);
    ipcRenderer.on(c.onEvent, listener);
    return () => ipcRenderer.removeListener(c.onEvent, listener);
  },
};
