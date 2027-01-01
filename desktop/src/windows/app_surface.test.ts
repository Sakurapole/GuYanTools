import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAppSurface } from './app_surface';
import { fillLensMap } from './liquid_glass';

const root = document.documentElement;
afterEach(() => {
  applyAppSurface({ surfaceMode: 'normal', theme: 'light' });
  root.classList.remove('light', 'surface-normal');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('liquid glass', () => {
  it('applies only a validated custom background in glass mode and clears it on reset', () => {
    const custom = { type: 'color' as const, color: '#91cce8', opacity: 0.55 };
    const surface = { theme: 'light' as const, surfaceMode: 'liquid-glass' as const };
    applyAppSurface({ ...surface, liquidGlassBackground: custom });
    expect(root.dataset.liquidBackground).toBe('color');
    expect(root.style.getPropertyValue('--ui-liquid-background-layer')).toContain('#91cce8');
    applyAppSurface({ ...surface, liquidGlassBackground: null });
    expect(root.dataset.liquidBackground).toBeUndefined();
    for (const surfaceMode of ['normal', 'acrylic'] as const) {
      applyAppSurface({ ...surface, surfaceMode, liquidGlassBackground: custom });
      expect(root.style.getPropertyValue('--ui-liquid-background-layer')).toBe('');
      expect(root.style.getPropertyValue('--ui-liquid-background-strength')).toBe('');
      expect(root.style.getPropertyValue('--ui-liquid-background-fit')).toBe('');
    }
  });

  it('uses one image per URL and ignores stale or failed loads without altering shared lenses', () => {
    const images: HTMLImageElement[] = [];
    vi.stubGlobal(
      'Image',
      class {
        constructor() {
          const image = document.createElement('img');
          images.push(image);
          return image;
        }
      }
    );
    const image = {
      type: 'image' as const,
      url: `app://home-layout-assets/${'a'.repeat(64)}.png`,
      opacity: 0.7,
      fit: 'cover' as const,
    };
    const surface = {
      surfaceMode: 'liquid-glass' as const,
      theme: 'light' as const,
      liquidGlassBackground: image,
    };
    applyAppSurface(surface);
    expect(root.dataset.liquidBackground).toBeUndefined();
    images[0].dispatchEvent(new Event('load'));
    expect(root.dataset.liquidBackground).toBe('image');
    expect(root.style.getPropertyValue('--ui-liquid-background-layer')).toContain(image.url);
    applyAppSurface({
      ...surface,
      theme: 'dark',
      liquidGlassBackground: { ...image, fit: 'stretch', opacity: 0.62 },
    });
    expect(images).toHaveLength(1);
    expect(root.style.getPropertyValue('--ui-liquid-background-fit')).toBe('100% 100%');
    expect(root.style.getPropertyValue('--ui-liquid-background-strength')).toBe('62%');
    applyAppSurface({
      ...surface,
      liquidGlassBackground: { ...image, url: image.url.replace('.png', '.jpg') },
    });
    images[1].dispatchEvent(new Event('error'));
    expect(root.dataset.liquidBackground).toBeUndefined();
    expect(root.style.getPropertyValue('--ui-liquid-background-layer')).toBe('');
    applyAppSurface(surface);
    const late = images[2].onload;
    applyAppSurface({ ...surface, surfaceMode: 'acrylic' });
    late?.call(images[2], new Event('load'));
    expect(root.dataset.liquidBackground).toBeUndefined();
    expect(root.style.getPropertyValue('--ui-liquid-background-layer')).toBe('');
  });

  it('bends all four edges inward, with a neutral centre and rounded corner normals', () => {
    const width = 121;
    const height = 81;
    const pixels = new Uint8ClampedArray(width * height * 4);
    fillLensMap(pixels, width, height, 15);
    function sample(x: number, y: number) {
      const offset = (y * width + x) * 4;
      return Array.from(pixels.subarray(offset, offset + 4));
    }
    expect(sample(60, 40)).toEqual([128, 128, 128, 255]);
    const left = sample(0, 40)[0];
    expect(left).toBeGreaterThan(225);
    expect(left).toBeGreaterThan(sample(6, 40)[0]);
    expect(sample(6, 40)[0]).toBeGreaterThan(sample(15, 40)[0]);
    expect(sample(120, 40)[0] + left).toBe(255);
    expect(sample(60, 0)[1]).toBeGreaterThan(225);
    expect(sample(60, 80)[1]).toBeLessThan(30);
    expect(sample(0, 0)[0]).toBe(sample(0, 0)[1]);
    expect(sample(0, 0)[0]).toBeLessThan(left);
    expect(sample(0, 0)[0]).toBeGreaterThan(175);
  });

  it('keeps the tint and ink without SVG support, then resets both when switching back', () => {
    vi.stubGlobal('SVGFEDisplacementMapElement', undefined);
    applyAppSurface({ theme: 'dark', surfaceMode: 'liquid-glass', windowOpacity: 0.62 });
    expect(root.matches('.dark.surface-liquid-glass')).toBe(true);
    expect(root.style.getPropertyValue('--ui-liquid-density')).toBe('0.62');
    expect(root.hasAttribute('data-glass-lenses')).toBe(false);
    applyAppSurface({ theme: 'light', surfaceMode: 'acrylic' });
    expect(root.matches('.light.surface-acrylic')).toBe(true);
    expect(root.matches('.dark, .surface-liquid-glass')).toBe(false);
    expect(root.style.getPropertyValue('--ui-liquid-density')).toBe('');
  });

  it('installs shared maps only once and releases them when leaving glass mode', () => {
    vi.stubGlobal('SVGFEImageElement', class {});
    vi.stubGlobal('SVGFEDisplacementMapElement', class {});
    vi.stubGlobal('CSS', { supports: () => true });
    const context = {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: vi.fn(),
    };
    const canvas: { getContext(type: '2d'): unknown } = HTMLCanvasElement.prototype;
    vi.spyOn(canvas, 'getContext').mockReturnValue(context);
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/png;base64,AA==');
    applyAppSurface({ theme: 'light', surfaceMode: 'liquid-glass' });
    const filters = document.querySelector('#gt-liquid-glass-filters');
    expect(filters?.querySelectorAll('filter')).toHaveLength(3);
    expect(filters?.querySelectorAll('feImage[width], feImage[height]')).toHaveLength(0);
    expect(filters?.querySelectorAll('#gt-liquid-panel feDisplacementMap')).toHaveLength(3);
    expect(root.hasAttribute('data-glass-lenses')).toBe(true);
    applyAppSurface({ theme: 'dark', surfaceMode: 'liquid-glass', windowOpacity: 0.8 });
    expect(document.querySelector('#gt-liquid-glass-filters')).toBe(filters);
    expect(encode).toHaveBeenCalledTimes(3);
    applyAppSurface({ theme: 'dark', surfaceMode: 'normal' });
    expect(filters?.isConnected).toBe(false);
    expect(root.hasAttribute('data-glass-lenses')).toBe(false);
  });
});
