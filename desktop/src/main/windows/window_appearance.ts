import type { BrowserWindow } from 'electron';
import type { AppSurfaceMode, AppTheme } from '@/contracts/app_config';

export function windowBackground(theme: AppTheme, surfaceMode: AppSurfaceMode) {
  return surfaceMode === 'acrylic' ? '#00000000' : theme === 'dark' ? '#101923' : '#f7fbff';
}

export function applyWindowAppearance(
  window: BrowserWindow,
  theme: AppTheme,
  windowOpacity: number,
  surfaceMode: AppSurfaceMode
) {
  const acrylic = surfaceMode === 'acrylic';
  // Lowering the window opacity after DWM composition can expose unblurred desktop content.
  window.setOpacity(acrylic ? 1 : Math.min(1, Math.max(0.55, windowOpacity)));
  window.setBackgroundColor(windowBackground(theme, surfaceMode));
  try {
    window.setBackgroundMaterial(acrylic ? 'acrylic' : 'none');
  } catch {
    // Keep the renderer's acrylic surface on platforms without system background material.
  }
}
