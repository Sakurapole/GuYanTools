import type { AppAppearanceConfig } from '@/contracts/app_config';
import { setLiquidGlassLenses } from './liquid_glass';

type SurfaceAppearance = Pick<AppAppearanceConfig, 'theme' | 'surfaceMode'> &
  Partial<Pick<AppAppearanceConfig, 'windowOpacity'>>;

// Used by the main shell and by standalone windows without a Pinia store.
export function applyAppSurface({ theme, surfaceMode, windowOpacity = 1 }: SurfaceAppearance) {
  const root = document.documentElement;
  root.classList.toggle('light', theme === 'light');
  root.classList.toggle('dark', theme === 'dark');
  root.classList.toggle('surface-normal', surfaceMode === 'normal');
  root.classList.toggle('surface-acrylic', surfaceMode === 'acrylic');
  root.classList.toggle('surface-liquid-glass', surfaceMode === 'liquid-glass');
  if (surfaceMode === 'liquid-glass') {
    // The native window stays opaque. Change the glass tint, never the ink.
    root.style.setProperty('--ui-liquid-density', String(windowOpacity));
  } else {
    root.style.removeProperty('--ui-liquid-density');
  }
  setLiquidGlassLenses(surfaceMode === 'liquid-glass');
}
