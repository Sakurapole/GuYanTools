import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PLUGIN_EXTENSION_LOCATIONS } from '@guyantools/plugin-sdk';
import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { it, expect, vi } from 'vitest';
import {
  bindExtensionWindow,
  isExtensionWindow,
  refreshExtensionWindows,
} from './extension_windows';

it('limits each secondary sender to its location and removes it on close', () => {
  const locations = ['tray', 'notification', 'quick-launch'] as const;
  const windows = locations.map((location, index) => {
    const webContents = { id: index + 1, isDestroyed: vi.fn(() => false), send: vi.fn() };
    const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: vi.fn(() => false) });
    bindExtensionWindow(win as unknown as BrowserWindow, location);
    for (const requested of [...locations, 'home', 'toolbar'])
      expect(isExtensionWindow(webContents.id, requested)).toBe(requested === location);
    return win;
  });
  expect(isExtensionWindow(99, 'tray')).toBe(false);
  refreshExtensionWindows();
  for (const win of windows)
    expect(win.webContents.send).toHaveBeenCalledExactlyOnceWith(
      'plugin-host:contributions-changed'
    );
  windows[0].emit('closed');
  windows[1].isDestroyed.mockReturnValue(true);
  windows[2].webContents.isDestroyed.mockReturnValue(true);
  expect(isExtensionWindow(1, 'tray')).toBe(false);
  expect(isExtensionWindow(2, 'notification')).toBe(false);
  refreshExtensionWindows();
  for (const win of windows) {
    expect(win.webContents.send).toHaveBeenCalledOnce();
    win.emit('closed');
  }
});

it('mounts every registry location in an actual window template', () => {
  const files = [
    'main/App',
    'main/components/topbar/topbar',
    'main/pages/Home/Home',
    'main/pages/Settings',
    'main/components/ui/ImagePreviewDialog',
    'main/pages/Knowledge/KnowledgePage',
    'tray-menu/App',
    'notification/App',
    'quick-launch/App',
  ];
  const mounted = new Set<string>();
  for (const file of files) {
    const source = readFileSync(path.resolve(__dirname, '../../windows', file + '.vue'), 'utf8');
    const tags = source.match(/<PluginExtensionHost\b[^>]*>/g) ?? [];
    for (const tag of tags) {
      const location = tag.match(/\blocation="([^"]+)"/)?.[1];
      if (location) mounted.add(location);
    }
  }
  expect([...mounted].sort()).toEqual([...PLUGIN_EXTENSION_LOCATIONS].sort());
});
