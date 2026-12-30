import type { BrowserWindow } from 'electron';
import type { AppSurfaceMode, AppTheme } from '@/contracts/app_config';

export function windowBackground(theme: AppTheme, surfaceMode: AppSurfaceMode) {
  return surfaceMode !== 'normal' ? '#00000000' : theme === 'dark' ? '#101923' : '#f7fbff';
}

export function applyWindowAppearance(
  window: BrowserWindow,
  theme: AppTheme,
  windowOpacity: number,
  surfaceMode: AppSurfaceMode
) {
  const useBackdrop = surfaceMode !== 'normal';
  try {
    window.setBackgroundMaterial(useBackdrop ? 'acrylic' : 'none');
  } catch {
    // The renderer also supplies a tinted backdrop on platforms without system material.
  }
  // Electron resets the window colour when clearing the Windows backdrop.
  window.setBackgroundColor(windowBackground(theme, surfaceMode));
  // Only liquid glass uses this preference to control the renderer's tint.
  window.setOpacity(surfaceMode === 'liquid-glass' ? 1 : Math.min(1, Math.max(0.55, windowOpacity)));
}
