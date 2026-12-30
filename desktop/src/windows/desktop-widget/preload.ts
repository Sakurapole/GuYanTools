import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopWebApi, DesktopWebAppearance } from '@/contracts/desktop_widgets';

function listen<T>(channel: string, callback: (payload: T) => void) {
  const receive = (_: Electron.IpcRendererEvent, value: T) => callback(value);
  ipcRenderer.on(channel, receive);
  return () => ipcRenderer.removeListener(channel, receive);
}

// Do not expose the main preload or pass IPC channel names from a widget.
const api: DesktopWebApi = {
  context: () => ipcRenderer.invoke('desktop:widget-context'),
  command: (trigger) => ipcRenderer.invoke('desktop:widget-command', trigger),
  remove: () => ipcRenderer.invoke('desktop:widget-remove'),
  onTheme: (listener) => listen<DesktopWebAppearance>('desktop:theme', listener),
  onRefresh: (listener) => listen('desktop:widget-refresh', listener),
  mountRemoteWidget: (input) => ipcRenderer.invoke('desktop:widget-mount', input),
  sendRemoteWidget: (input) => ipcRenderer.invoke('desktop:widget-input', input),
  onRemoteWidgetFrame: (listener) => listen('plugin-host:remote-ui:frame', listener),
  readRemoteWidgetAsset: (id, asset) => ipcRenderer.invoke('desktop:widget-asset', id, asset),
  runRemoteWidgetComponentAction: (id, node, action) =>
    ipcRenderer.invoke('desktop:widget-component', id, node, action),
};
contextBridge.exposeInMainWorld('desktopWidget', api);
