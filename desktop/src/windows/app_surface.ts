import {
  normalizeLiquidGlassBackground,
  type AppAppearanceConfig,
  type LiquidGlassBackground,
} from '@/contracts/app_config';
import { setLiquidGlassLenses } from './liquid_glass';

type SurfaceAppearance = Pick<AppAppearanceConfig, 'theme' | 'surfaceMode'> &
  Partial<Pick<AppAppearanceConfig, 'windowOpacity' | 'liquidGlassBackground'>>;

let sceneImage: HTMLImageElement | undefined;

function applyLiquidBackground(root: HTMLElement, background: LiquidGlassBackground | null) {
  const url = background?.type === 'image' ? background.url : '';
  if (sceneImage && sceneImage.src !== url) {
    sceneImage.onload = null;
    sceneImage.onerror = null;
    sceneImage = undefined;
  }
  if (!background) {
    delete root.dataset.liquidBackground;
    root.style.removeProperty('--ui-liquid-background-layer');
    root.style.removeProperty('--ui-liquid-background-fit');
    root.style.removeProperty('--ui-liquid-background-strength');
    return;
  }

  const fit = background.type === 'image' ? background.fit : 'cover';
  root.style.setProperty('--ui-liquid-background-fit', fit === 'stretch' ? '100% 100%' : fit);
  root.style.setProperty('--ui-liquid-background-strength', `${background.opacity * 100}%`);
  if (background.type === 'color') {
    root.style.setProperty(
      '--ui-liquid-background-layer',
      `linear-gradient(${background.color}, ${background.color})`
    );
    root.dataset.liquidBackground = 'color';
    return;
  }

  // Only switch the scene after a successful load. Missing assets and older
  // configurations retain the built-in scene, even after restarting the app.
  if (sceneImage) return;
  delete root.dataset.liquidBackground;
  root.style.removeProperty('--ui-liquid-background-layer');
  const image = new Image();
  sceneImage = image;
  image.onload = () => {
    if (sceneImage !== image) return;
    root.style.setProperty('--ui-liquid-background-layer', `url("${url}")`);
    root.dataset.liquidBackground = 'image';
  };
  image.onerror = () => {
    if (sceneImage === image) sceneImage = undefined;
  };
  image.src = url;
}

// Used by the main shell and by standalone windows without a Pinia store.
export function applyAppSurface({
  theme,
  surfaceMode,
  windowOpacity = 1,
  liquidGlassBackground,
}: SurfaceAppearance) {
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
  applyLiquidBackground(
    root,
    surfaceMode === 'liquid-glass' ? normalizeLiquidGlassBackground(liquidGlassBackground) : null
  );
  setLiquidGlassLenses(surfaceMode === 'liquid-glass');
}
