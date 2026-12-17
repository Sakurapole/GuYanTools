import type { BrowserWindow } from 'electron';
import type { PluginExtensionLocation } from '@guyantools/plugin-sdk';

// Only the window creator may associate an auxiliary shell with an extension location.
const shells = new Map<number, { window: BrowserWindow; location: PluginExtensionLocation }>();
export function bindExtensionWindow(
  window: BrowserWindow,
  location: 'tray' | 'quick-launch' | 'notification'
) {
  const id = window.webContents.id;
  shells.set(id, { window, location });
  window.once('closed', () => shells.delete(id));
}
export function isExtensionWindow(id: number, location: string) {
  const target = shells.get(id);
  return target?.location === location && !target.window.isDestroyed();
}
export function refreshExtensionWindows() {
  for (const { window } of shells.values())
    if (!window.isDestroyed() && !window.webContents.isDestroyed())
      window.webContents.send('plugin-host:contributions-changed');
}
