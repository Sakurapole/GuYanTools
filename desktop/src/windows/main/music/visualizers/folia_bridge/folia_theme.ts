import { useEffect, useMemo, useState } from 'react';
import type { DualTheme, Theme } from '../folia/types';
import type { CoverPalette, PaletteTone } from '../folia/utils/builtinTheme/coverPaletteAnalysis';
import { generateBuiltinDualTheme } from '../folia/utils/builtinTheme/generateBuiltinDualTheme';
import {
  ACCENT_MIN_CONTRAST,
  ACCENT_OKLCH_RANGES,
  BACKGROUND_TONES,
  MIN_BACKGROUND_SATURATION,
  PRIMARY_MIN_CONTRAST,
  PRIMARY_RANGES,
  SECONDARY_MIN_CONTRAST,
  SECONDARY_RANGES,
  type Range,
  type ThemeMode,
} from '../folia/utils/builtinTheme/themeColorRanges';
import { pickBuiltinThemeDescriptions } from '../folia/utils/builtinTheme/themeDescriptionTable';
import { pickBuiltinThemeNames } from '../folia/utils/builtinTheme/themeNameTable';
import { extractThemeColorsFromPixels } from '../folia/utils/colorExtractor';
import { extractRepresentativeColorsFromPixels } from '../folia/utils/colorPalette';
import {
  adjustLightnessForContrast,
  adjustOklchLightnessForContrast,
  clamp01,
  getHueDistance,
  getOklabDistance,
  hexToHsl,
  hexToOklch,
  hslToHex,
  normalizeHue,
  type Hsl,
} from '../folia/utils/themeColorMath';

export const DEFAULT_LYRICS_ICONS: readonly string[] = [
  'Sparkles',
  'Music',
  'Star',
  'Moon',
  'Feather',
  'Disc3',
  'Orbit',
  'Cloud',
];

export interface FoliaCoverPalette {
  readonly themeColors: readonly string[];
  readonly representativeColors: readonly string[];
}

export interface ResolvedFoliaThemePair {
  readonly dualTheme: DualTheme;
  readonly coverColors: readonly string[];
  readonly representativeColors: readonly string[];
}

const MAX_PALETTE_CACHE = 180;
const PALETTE_SAMPLE_SIZE = 50;
const COVER_FETCH_SIZE = 160;
const IMAGE_LOAD_TIMEOUT_MS = 8000;
const EMPTY_PALETTE: FoliaCoverPalette = { themeColors: [], representativeColors: [] };

const VIVID_COVER_CHROMA = 0.18;
const MIN_CHROMATIC_CHROMA = 0.028;
const MIN_CHROMATIC_SATURATION = 0.1;
const MIN_SUPPORT_CHROMA = 0.04;
const MIN_SUPPORT_HUE_DISTANCE = 24;
const MIN_ACCENT_SECONDARY_DISTANCE = 0.07;
const NEUTRAL_SECONDARY_SATURATION = 0.06;
const AMBER_HUE = 70;
const GREEN_HUE = 150;
const YELLOW_SPLIT_HUE = 118;
const DARK_HUE_PULL = 0.7;

const paletteCache = new Map<string, FoliaCoverPalette>();
const paletteInFlight = new Map<string, Promise<FoliaCoverPalette>>();

function touchPaletteCache(key: string, value: FoliaCoverPalette): void {
  if (paletteCache.has(key)) {
    paletteCache.delete(key);
  } else if (paletteCache.size >= MAX_PALETTE_CACHE) {
    const oldest = paletteCache.keys().next().value;
    if (oldest !== undefined) {
      paletteCache.delete(oldest);
    }
  }
  paletteCache.set(key, value);
}

/** Shrink high-resolution remote cover URLs when sampling 50x50 color palettes. */
export function normalizeThemeSampleUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname.endsWith('.music.126.net') &&
      !url.searchParams.has('param')
    ) {
      url.searchParams.set('param', `${COVER_FETCH_SIZE}y${COVER_FETCH_SIZE}`);
      return url.toString();
    }
  } catch {
    return trimmed;
  }
  return trimmed;
}

/** Read a 50x50 RGBA pixel grid from a single image source (direct CORS or data URL). */
function readImageElementPixels(imageUrl: string): Promise<Uint8ClampedArray | null> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;

    const finish = (pixels: Uint8ClampedArray | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(pixels);
    };

    const timer = setTimeout(() => finish(null), IMAGE_LOAD_TIMEOUT_MS);

    if (!imageUrl.startsWith('data:') && !imageUrl.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
    }
    img.decoding = 'async';

    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        finish(null);
        return;
      }

      canvas.width = PALETTE_SAMPLE_SIZE;
      canvas.height = PALETTE_SAMPLE_SIZE;

      try {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, PALETTE_SAMPLE_SIZE, PALETTE_SAMPLE_SIZE);
        finish(ctx.getImageData(0, 0, PALETTE_SAMPLE_SIZE, PALETTE_SAMPLE_SIZE).data);
      } catch {
        // Canvas taint or unsupported pixel readback falls back cleanly.
        finish(null);
      }
    };

    img.onerror = () => finish(null);
    img.src = imageUrl;

    if (img.complete && img.naturalWidth > 0) {
      img.onload?.(new Event('load'));
    }
  });
}

/**
 * Read a 50x50 RGBA pixel grid from a cover image.
 * Falls back to the host main-process cover fetcher when remote image CDNs omit CORS headers.
 */
async function loadCoverPixelsForTheme(imageUrl: string): Promise<Uint8ClampedArray | null> {
  const direct = await readImageElementPixels(imageUrl);
  if (direct) return direct;

  if (
    typeof window !== 'undefined' &&
    /^https?:\/\//i.test(imageUrl) &&
    typeof window.musicApi?.readCoverDataUrl === 'function'
  ) {
    try {
      const dataUrl = await window.musicApi.readCoverDataUrl(imageUrl);
      if (dataUrl) {
        return await readImageElementPixels(dataUrl);
      }
    } catch {
      return null;
    }
  }

  return null;
}

/** Extract identity colors and representative background colors using Folia's OKLab and median-cut algorithms. */
export function extractFoliaPaletteFromPixels(
  pixels: Uint8ClampedArray,
  count = 5
): FoliaCoverPalette {
  const themeColors = extractThemeColorsFromPixels(pixels, count);
  const representativeColors = extractRepresentativeColorsFromPixels(pixels, count);
  return {
    themeColors,
    representativeColors: representativeColors.length > 0 ? representativeColors : themeColors,
  };
}

/** Peek a cached cover palette without triggering network or canvas work. */
export function peekCachedFoliaCoverPalette(
  coverUrl: string | undefined
): FoliaCoverPalette | null {
  const normalized = normalizeThemeSampleUrl(coverUrl);
  if (!normalized) return null;
  return paletteCache.get(normalized) ?? null;
}

/** Extract and cache cover colors for a cover URL using Folia's color extraction pipeline. */
export function extractFoliaCoverPalette(
  coverUrl: string | undefined,
  count = 5
): Promise<FoliaCoverPalette> {
  const normalized = normalizeThemeSampleUrl(coverUrl);
  if (!normalized) {
    return Promise.resolve(EMPTY_PALETTE);
  }

  const cached = paletteCache.get(normalized);
  if (cached) {
    return Promise.resolve(cached);
  }

  const pending = paletteInFlight.get(normalized);
  if (pending) {
    return pending;
  }

  const task: Promise<FoliaCoverPalette> = loadCoverPixelsForTheme(normalized)
    .then((pixels): FoliaCoverPalette => {
      if (!pixels) {
        return EMPTY_PALETTE;
      }
      const extracted = extractFoliaPaletteFromPixels(pixels, count);
      if (extracted.themeColors.length > 0 || extracted.representativeColors.length > 0) {
        touchPaletteCache(normalized, extracted);
      }
      return extracted;
    })
    .catch((): FoliaCoverPalette => EMPTY_PALETTE)
    .finally(() => {
      paletteInFlight.delete(normalized);
    });

  paletteInFlight.set(normalized, task);
  return task;
}

/** Clear cached extracted cover palettes (primarily for unit tests). */
export function resetFoliaThemeCache(): void {
  paletteCache.clear();
  paletteInFlight.clear();
}

/** Create a deterministic PRNG seeded from a string or number. */
export function createDeterministicRandom(seed: string | number): () => number {
  const input = String(seed);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Compose a deterministic seed string incorporating an optional regeneration variant offset. */
export function formatFoliaThemeSeed(seed: string | number, variant = 0): string {
  const base = String(seed || 'guyantools-music');
  return variant > 0 ? `${base}#v${variant}` : base;
}

type ParsedSwatch = Hsl & {
  hex: string;
  chroma: number;
  oklchHue: number;
  score: number;
};

const between = (random: () => number, [min, max]: Range) => min + random() * (max - min);

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const progress = clamp01((value - edge0) / (edge1 - edge0));
  return progress * progress * (3 - 2 * progress);
};

const steerHueForDarkAccent = (hue: number) => {
  if (hue < YELLOW_SPLIT_HUE) {
    return hue + (AMBER_HUE - hue) * DARK_HUE_PULL * smoothstep(78, 92, hue);
  }
  return hue + (GREEN_HUE - hue) * DARK_HUE_PULL * (1 - smoothstep(134, 148, hue));
};

const lerpHue = (from: number, to: number, amount: number) => {
  const delta = ((to - from + 540) % 360) - 180;
  return normalizeHue(from + delta * amount);
};

function parseCoverSwatches(coverColors: readonly string[]): ParsedSwatch[] {
  const swatches: ParsedSwatch[] = [];
  for (const hex of coverColors) {
    const hsl = hexToHsl(hex);
    const oklch = hexToOklch(hex);
    if (!hsl || !oklch) continue;
    const score = oklch.C * Math.max(0.05, 1 - Math.abs(hsl.l - 0.52) * 1.15);
    swatches.push({
      ...hsl,
      hex,
      chroma: oklch.C,
      oklchHue: oklch.h,
      score,
    });
  }
  return swatches;
}

/**
 * Derive a cover-faithful palette from extracted swatches.
 * Unlike Folia's poster-only random complementary jumps, every role stays anchored to hues
 * actually present in the artwork (or close analogous variations when the cover is single-hue).
 */
function buildCoverFaithfulPalette(
  swatches: readonly ParsedSwatch[],
  variant: number,
  random: () => number
): {
  palette: CoverPalette;
  accentOklchHue: number;
  accentSwatchChroma: number;
  secondaryHue: number;
  isAchromatic: boolean;
} {
  const chromaticSwatches = swatches.filter(
    (item) => item.chroma >= MIN_CHROMATIC_CHROMA && item.s >= MIN_CHROMATIC_SATURATION
  );
  const isAchromatic = chromaticSwatches.length === 0;
  const pool = isAchromatic ? swatches : chromaticSwatches;

  const primary = pool.find((item) => item.score > 0.012) ?? pool[0];
  const mostVivid = pool.reduce(
    (best, candidate) => (candidate.chroma > best.chroma ? candidate : best),
    primary
  );
  const distinctSupports = isAchromatic
    ? []
    : pool.filter(
        (candidate) =>
          candidate !== primary &&
          candidate.chroma >= MIN_SUPPORT_CHROMA &&
          getHueDistance(candidate.h, primary.h) >= MIN_SUPPORT_HUE_DISTANCE
      );

  let base = primary;
  let accentSwatch = distinctSupports[0] ?? mostVivid;
  let scheme: CoverPalette['scheme'] = isAchromatic
    ? 'monochrome'
    : distinctSupports.length > 0
      ? 'duotone'
      : 'analogous';
  let tone: PaletteTone = isAchromatic ? 'ink' : 'tinted';
  let accentHueOffset = 0;

  if (variant > 0) {
    const slot = variant % 4;
    if (isAchromatic) {
      base = pool[variant % pool.length];
      accentSwatch = pool[(variant + 1) % pool.length] ?? primary;
      tone = slot === 1 ? 'tinted' : 'ink';
      scheme = 'monochrome';
    } else if (distinctSupports.length > 0) {
      const support = distinctSupports[(variant - 1) % distinctSupports.length];
      if (slot === 1) {
        // Swap primary and secondary artwork colors.
        base = support;
        accentSwatch = mostVivid === support ? primary : mostVivid;
        tone = 'rich';
        scheme = 'duotone';
      } else if (slot === 2) {
        base = primary;
        accentSwatch = distinctSupports[variant % distinctSupports.length] ?? mostVivid;
        tone = 'rich';
        scheme = 'duotone';
      } else if (slot === 3) {
        base = pool[variant % pool.length];
        accentSwatch = support;
        tone = 'ink';
        scheme = 'duotone';
      } else {
        base = primary;
        accentSwatch = support;
        tone = 'tinted';
        scheme = 'duotone';
      }
    } else {
      // Single-hue artwork: cycle among chromatic cover swatches, tones, and subtle analogous shifts.
      const swatchPick = pool[variant % pool.length];
      base = slot === 2 ? swatchPick : primary;
      accentSwatch = slot === 1 ? mostVivid : (pool[(variant + 1) % pool.length] ?? mostVivid);
      tone = slot === 1 ? 'rich' : slot === 3 ? 'ink' : 'tinted';
      accentHueOffset = slot === 2 ? (variant % 2 === 0 ? 12 : -12) : (random() - 0.5) * 10;
      scheme = 'analogous';
    }
  }

  const accentHue = normalizeHue(accentSwatch.h + accentHueOffset);
  const accentOklchHue = normalizeHue(accentSwatch.oklchHue + accentHueOffset);
  const hueGap = getHueDistance(base.h, accentHue);

  // Keep secondary text in the base family unless the accent is a close neighbor,
  // avoiding muddy third hues created by interpolating across opposite sides of the wheel.
  const secondaryHue =
    hueGap <= 48 ? lerpHue(base.h, accentHue, 0.25 + random() * 0.2) : normalizeHue(base.h);

  const palette: CoverPalette = {
    baseHue: normalizeHue(base.h),
    baseSaturation: isAchromatic ? Math.min(base.s, 0.08) : base.s,
    baseLightness: base.l,
    baseChroma: isAchromatic
      ? Math.min(base.chroma, 0.018)
      : Math.max(base.chroma, accentSwatch.chroma * 0.85),
    accentHue,
    scheme,
    tone,
  };

  return {
    palette,
    accentOklchHue,
    accentSwatchChroma: isAchromatic ? Math.min(accentSwatch.chroma, 0.02) : accentSwatch.chroma,
    secondaryHue,
    isAchromatic,
  };
}

function buildCoverFaithfulModeTheme(
  mode: ThemeMode,
  palette: CoverPalette,
  accentOklchHue: number,
  accentSwatchChroma: number,
  secondaryHue: number,
  isAchromatic: boolean,
  random: () => number,
  name: string,
  description: string
): Theme {
  const tone = BACKGROUND_TONES[palette.tone];
  const baseLightnessRange = mode === 'dark' ? tone.darkLightness : tone.lightLightness;
  const baseSaturationRange = mode === 'dark' ? tone.darkSaturation : tone.lightSaturation;
  const coverWeight = isAchromatic ? 0.28 : 0.72 + 0.28 * clamp01(palette.baseSaturation / 0.6);

  // Give chromatic light themes a soft visible wash of the cover hue rather than flat white.
  const lightnessRange: Range =
    mode === 'light' && !isAchromatic
      ? [
          Math.max(0.885, baseLightnessRange[0] - 0.015),
          Math.max(0.915, baseLightnessRange[1] - 0.012),
        ]
      : baseLightnessRange;
  const saturationMultiplier = mode === 'light' && !isAchromatic ? 1.55 : 1.05;
  const rawBackgroundSat =
    between(random, baseSaturationRange) * coverWeight * saturationMultiplier;
  const backgroundSaturation = isAchromatic
    ? Math.min(0.06, Math.max(0.015, rawBackgroundSat))
    : Math.min(
        mode === 'light' ? 0.44 : 0.56,
        Math.max(MIN_BACKGROUND_SATURATION, rawBackgroundSat)
      );

  const backgroundColor = hslToHex({
    h: palette.baseHue,
    s: backgroundSaturation,
    l: between(random, lightnessRange),
  });

  const primaryRanges = PRIMARY_RANGES[mode];
  const primarySaturation = isAchromatic
    ? between(random, [0.02, 0.07])
    : mode === 'light'
      ? between(random, [0.28, 0.48])
      : between(random, [0.16, 0.34]);
  const primaryLightness =
    mode === 'light' && !isAchromatic
      ? between(random, [0.14, 0.22])
      : between(random, primaryRanges.lightness);
  const primaryColor = adjustLightnessForContrast(
    hslToHex({
      h: palette.baseHue,
      s: primarySaturation,
      l: primaryLightness,
    }),
    backgroundColor,
    PRIMARY_MIN_CONTRAST
  );

  const accentRanges = ACCENT_OKLCH_RANGES[mode];
  const accentLightness = between(random, accentRanges.lightness);
  const [minChroma, baseMaxChroma] = accentRanges.chroma;
  const maxChroma = mode === 'light' ? baseMaxChroma + 0.018 : baseMaxChroma + 0.015;
  const vividness = clamp01(
    Math.max(accentSwatchChroma, palette.baseChroma * 0.8) / VIVID_COVER_CHROMA
  );
  const accentChroma = isAchromatic
    ? between(random, [0.01, 0.024])
    : (minChroma + (maxChroma - minChroma) * vividness) * between(random, [0.96, 1.06]);

  const accentColor = adjustOklchLightnessForContrast(
    {
      L: accentLightness,
      C: accentChroma,
      h: mode === 'light' && !isAchromatic ? steerHueForDarkAccent(accentOklchHue) : accentOklchHue,
    },
    backgroundColor,
    ACCENT_MIN_CONTRAST
  );

  const secondaryRanges = SECONDARY_RANGES[mode];
  const buildSecondary = (saturation: number, lightness: number) =>
    adjustLightnessForContrast(
      hslToHex({ h: secondaryHue, s: saturation, l: lightness }),
      backgroundColor,
      SECONDARY_MIN_CONTRAST
    );
  const secondaryLightness = between(random, secondaryRanges.lightness);
  const secondarySaturation = isAchromatic
    ? between(random, [0.02, 0.06])
    : between(random, secondaryRanges.saturation) * 0.85;
  let secondaryColor = buildSecondary(secondarySaturation, secondaryLightness);

  if (getOklabDistance(secondaryColor, accentColor) < MIN_ACCENT_SECONDARY_DISTANCE) {
    secondaryColor = buildSecondary(NEUTRAL_SECONDARY_SATURATION, secondaryLightness);
    if (getOklabDistance(secondaryColor, accentColor) < MIN_ACCENT_SECONDARY_DISTANCE) {
      secondaryColor = buildSecondary(NEUTRAL_SECONDARY_SATURATION, secondaryRanges.lightness[0]);
    }
  }

  return {
    name,
    description,
    backgroundColor,
    primaryColor,
    accentColor,
    secondaryColor,
    fontStyle: 'sans',
    animationIntensity: 'normal',
    wordColors: [],
    lyricsIcons: [...DEFAULT_LYRICS_ICONS],
    provider: 'Built-in',
  };
}

/** Build a deterministic Folia DualTheme anchored faithfully to extracted cover colors. */
export function buildFoliaDualTheme(
  seed: string | number,
  coverColors: readonly string[] = [],
  variant = 0
): DualTheme {
  const random = createDeterministicRandom(formatFoliaThemeSeed(seed, variant));
  const swatches = parseCoverSwatches(coverColors);

  if (swatches.length === 0) {
    const pair = generateBuiltinDualTheme({ coverColors: [], random });
    const icons = [...DEFAULT_LYRICS_ICONS];
    return {
      light: {
        ...pair.light,
        lyricsIcons: pair.light.lyricsIcons?.length ? pair.light.lyricsIcons : icons,
      },
      dark: {
        ...pair.dark,
        lyricsIcons: pair.dark.lyricsIcons?.length ? pair.dark.lyricsIcons : icons,
      },
    };
  }

  const { palette, accentOklchHue, accentSwatchChroma, secondaryHue, isAchromatic } =
    buildCoverFaithfulPalette(swatches, variant, random);
  const names = pickBuiltinThemeNames(palette, random);
  const descriptions = pickBuiltinThemeDescriptions(palette, random);

  return {
    light: buildCoverFaithfulModeTheme(
      'light',
      palette,
      accentOklchHue,
      accentSwatchChroma,
      secondaryHue,
      isAchromatic,
      random,
      names.light,
      descriptions.light
    ),
    dark: buildCoverFaithfulModeTheme(
      'dark',
      palette,
      accentOklchHue,
      accentSwatchChroma,
      secondaryHue,
      isAchromatic,
      random,
      names.dark,
      descriptions.dark
    ),
  };
}

/** Resolve a Folia DualTheme asynchronously from a seed and optional cover image URL. */
export async function resolveFoliaDualTheme(options: {
  seed: string | number;
  coverUrl?: string;
  variant?: number;
  count?: number;
}): Promise<ResolvedFoliaThemePair> {
  const variant = options.variant ?? 0;
  const palette = options.coverUrl
    ? await extractFoliaCoverPalette(options.coverUrl, options.count ?? 5)
    : EMPTY_PALETTE;
  const dualTheme = buildFoliaDualTheme(options.seed, palette.themeColors, variant);
  return {
    dualTheme,
    coverColors: palette.themeColors,
    representativeColors: palette.representativeColors,
  };
}

/** Detect whether the host document currently uses a light theme. */
export function detectHostDaylight(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const root = document.documentElement;
  const dataTheme = root.getAttribute('data-theme')?.toLowerCase();
  if (dataTheme === 'light') return true;
  if (dataTheme === 'dark') return false;
  if (root.classList.contains('light')) return true;
  if (root.classList.contains('dark')) return false;
  return false;
}

/** Resolve the active Folia Theme for the current song cover and host light/dark mode. */
export function useFoliaSongTheme(
  coverUrl: string | undefined,
  seed: string | number,
  isDaylight: boolean,
  variant = 0
): Theme {
  const cachedPalette = useMemo(() => peekCachedFoliaCoverPalette(coverUrl), [coverUrl]);
  const fallbackPair = useMemo(
    () => buildFoliaDualTheme(seed, cachedPalette?.themeColors ?? [], variant),
    [seed, cachedPalette, variant]
  );
  const [extractedPair, setExtractedPair] = useState<{
    key: string;
    pair: DualTheme;
  } | null>(null);

  const cacheKey = `${formatFoliaThemeSeed(seed, variant)}|${normalizeThemeSampleUrl(coverUrl) ?? ''}`;

  useEffect(() => {
    if (!coverUrl || cachedPalette) {
      return;
    }
    let cancelled = false;
    void extractFoliaCoverPalette(coverUrl, 5)
      .then((palette) => {
        if (cancelled || palette.themeColors.length === 0) return;
        setExtractedPair({
          key: cacheKey,
          pair: buildFoliaDualTheme(seed, palette.themeColors, variant),
        });
      })
      .catch((): undefined => undefined);

    return () => {
      cancelled = true;
    };
  }, [cacheKey, coverUrl, cachedPalette, seed, variant]);

  const activePair =
    extractedPair && extractedPair.key === cacheKey ? extractedPair.pair : fallbackPair;
  return isDaylight ? activePair.light : activePair.dark;
}
