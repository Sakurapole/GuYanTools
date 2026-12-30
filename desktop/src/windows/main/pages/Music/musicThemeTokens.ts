import type { Theme } from '../../music/visualizers/folia/types';
import { colorWithAlpha } from '../../music/visualizers/folia/utils/colorMix';
import {
  adjustLightnessForContrast,
  getContrastRatio,
  mixHexColors,
  parseThemeColor,
} from '../../music/visualizers/folia/utils/themeColorMath';

export interface MusicAcrylicTokenInput {
  readonly theme: Theme;
  readonly isDaylight: boolean;
  readonly coverColors?: readonly string[];
  readonly representativeColors?: readonly string[];
}

export interface MusicAcrylicTokenSet {
  /** --music-* custom properties synced to both .music-page and documentElement portals. */
  readonly portalVars: Record<string, string>;
  /** Full custom property map bound directly on .music-page to drive all descendant UI controls. */
  readonly pageVars: Record<string, string>;
  /** Compact palette swatches (surface, accent, secondary) for UI theme previews. */
  readonly swatches: readonly [string, string, string];
}

const LIGHT_ON_DARK_INK = '#f5fbff';

/** Strip Folia's built-in marker suffix for compact UI labels. */
export function formatFoliaThemeDisplayName(name: string | undefined): string {
  if (!name) return '封面主题';
  return name.replace(/\s+Built-in$/i, '').trim() || name;
}

/** Pick an accessible foreground color (>= 4.5:1 when reachable) against a filled button surface. */
export function resolveContrastingActionInk(
  backgroundHex: string,
  preferredDark: string,
  preferredLight: string
): string {
  const candidates = [preferredLight, preferredDark, '#ffffff', '#0b141c'];
  let best = candidates[0];
  let bestRatio = getContrastRatio(best, backgroundHex);

  for (const candidate of candidates.slice(1)) {
    const ratio = getContrastRatio(candidate, backgroundHex);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = candidate;
    }
  }

  if (bestRatio >= 4.5) {
    return best;
  }

  return adjustLightnessForContrast(best, backgroundHex, 4.5);
}

function toRgbTriplet(color: string, fallback: string): string {
  const parsed = parseThemeColor(color);
  if (!parsed) return fallback;
  return `${parsed.r} ${parsed.g} ${parsed.b}`;
}

/**
 * Derive a translucent acrylic CSS token set from a Folia Theme.
 * Keeps panels, popovers, inputs, and buttons genuinely translucent with frosted backdrop blur
 * while preserving the extracted cover hue and accessible text contrast in light and dark modes.
 */
export function buildMusicAcrylicTokens(input: MusicAcrylicTokenInput): MusicAcrylicTokenSet {
  const { theme, isDaylight } = input;
  const isDark = !isDaylight;
  const coverColors = input.coverColors ?? [];
  const repColors = input.representativeColors ?? [];

  const bgPage = theme.backgroundColor;
  const accent = theme.accentColor;
  const surface = isDark
    ? mixHexColors(mixHexColors(bgPage, accent, 0.09), '#ffffff', 0.065)
    : mixHexColors(bgPage, '#ffffff', 0.44);
  const surfaceMuted = isDark
    ? mixHexColors(bgPage, accent, 0.06)
    : mixHexColors(bgPage, accent, 0.08);

  const ink = theme.primaryColor;
  const inkSecondary = mixHexColors(theme.primaryColor, theme.secondaryColor, 0.35);
  const inkMuted = theme.secondaryColor;
  const inkSubtle = mixHexColors(theme.secondaryColor, surface, 0.34);

  const accentHover = isDark
    ? mixHexColors(accent, '#ffffff', 0.16)
    : mixHexColors(accent, ink, 0.14);
  const accentInk = adjustLightnessForContrast(accent, surface, 4.5);
  const accentRgb = toRgbTriplet(accent, '102 204 255');

  /* Resolve action text contrast against the composited translucent glass fill over the surface. */
  const primaryAlpha = isDark ? 0.38 : 0.34;
  const primaryComposited = mixHexColors(surface, accent, primaryAlpha);
  const actionText = resolveContrastingActionInk(
    primaryComposited,
    ink,
    isDark ? ink : LIGHT_ON_DARK_INK
  );

  const ambientPrimary = repColors[0] || coverColors[0] || accent;
  const ambientSecondary = repColors[1] || coverColors[1] || theme.secondaryColor;

  const acrylicFilter = isDark ? 'blur(24px) saturate(1.45)' : 'blur(24px) saturate(1.75)';
  const controlAcrylicFilter = isDark ? 'blur(16px) saturate(1.4)' : 'blur(16px) saturate(1.65)';
  const acrylicCanvas = isDark
    ? [
        `radial-gradient(72% 62% at 8% 0%, ${colorWithAlpha(ambientPrimary, 0.18)}, transparent 72%)`,
        `radial-gradient(58% 48% at 94% 18%, ${colorWithAlpha(ambientSecondary, 0.13)}, transparent 74%)`,
        `linear-gradient(155deg, ${colorWithAlpha(bgPage, 0.18)}, ${colorWithAlpha(surface, 0.1)})`,
      ].join(', ')
    : [
        `radial-gradient(72% 62% at 8% 0%, ${colorWithAlpha(ambientPrimary, 0.18)}, transparent 72%)`,
        `radial-gradient(58% 48% at 94% 18%, ${colorWithAlpha(ambientSecondary, 0.13)}, transparent 74%)`,
        `linear-gradient(155deg, ${colorWithAlpha(bgPage, 0.14)}, ${colorWithAlpha(surface, 0.08)})`,
      ].join(', ');

  const surfaceBase = colorWithAlpha(surface, isDark ? 0.22 : 0.16);
  const surfaceBaseMuted = colorWithAlpha(surfaceMuted, isDark ? 0.16 : 0.12);
  const surfacePanel = colorWithAlpha(surface, isDark ? 0.42 : 0.34);
  const surfacePanelMuted = colorWithAlpha(surfaceMuted, isDark ? 0.26 : 0.2);
  const surfaceElevated = colorWithAlpha(surface, isDark ? 0.48 : 0.44);
  const surfaceStrong = colorWithAlpha(surface, isDark ? 0.62 : 0.54);
  const surfaceInput = colorWithAlpha(isDark ? surfaceMuted : surface, isDark ? 0.3 : 0.28);

  const borderBase = mixHexColors(ink, accent, 0.26);
  const border = colorWithAlpha(borderBase, isDark ? 0.18 : 0.16);
  const borderAccent = colorWithAlpha(accent, isDark ? 0.5 : 0.5);
  const borderAccentSoft = colorWithAlpha(accent, isDark ? 0.28 : 0.3);
  const highlight = isDark
    ? colorWithAlpha(mixHexColors('#ffffff', accent, 0.24), 0.15)
    : 'rgba(255, 255, 255, 0.68)';

  const panelShadow = isDark
    ? `0 18px 44px rgba(0, 0, 0, 0.28), inset 0 1px 0 ${highlight}`
    : `0 16px 40px ${colorWithAlpha(ink, 0.13)}, inset 0 1px 0 ${highlight}`;
  const panelShadowHover = isDark
    ? `0 22px 56px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${colorWithAlpha(mixHexColors('#ffffff', accent, 0.24), 0.2)}`
    : `0 20px 52px ${colorWithAlpha(ink, 0.18)}, inset 0 1px 0 rgba(255, 255, 255, 0.8)`;
  const popoverShadow = isDark
    ? `0 20px 48px rgba(0, 0, 0, 0.4), inset 0 1px 0 ${highlight}`
    : `0 18px 42px ${colorWithAlpha(ink, 0.17)}, inset 0 1px 0 rgba(255, 255, 255, 0.78)`;

  const hoverBg = colorWithAlpha(accent, isDark ? 0.16 : 0.13);
  const activeBg = colorWithAlpha(accent, isDark ? 0.24 : 0.21);
  const focusRingColor = colorWithAlpha(accent, 0.32);

  /* Translucent frosted-glass button tokens instead of opaque solid fills. */
  const primaryBtnBg = colorWithAlpha(accent, primaryAlpha);
  const primaryBtnHoverBg = colorWithAlpha(accentHover, isDark ? 0.52 : 0.48);
  const primaryBtnBorder = colorWithAlpha(accent, isDark ? 0.56 : 0.52);
  const primaryBtnShadow = `inset 0 1px 0 ${highlight}, 0 6px 18px ${colorWithAlpha(accent, isDark ? 0.22 : 0.16)}`;

  const secondaryTint = mixHexColors(surface, accent, 0.18);
  const secondaryHoverTint = mixHexColors(surface, accent, 0.3);
  const secondaryBtnBg = colorWithAlpha(secondaryTint, isDark ? 0.32 : 0.34);
  const secondaryBtnHoverBg = colorWithAlpha(secondaryHoverTint, isDark ? 0.44 : 0.46);
  const secondaryBtnBorder = colorWithAlpha(borderBase, isDark ? 0.22 : 0.2);
  const secondaryBtnHoverBorder = colorWithAlpha(accent, isDark ? 0.48 : 0.46);
  const secondaryBtnShadow = isDark
    ? `inset 0 1px 0 ${highlight}, 0 4px 14px rgba(0, 0, 0, 0.16)`
    : `inset 0 1px 0 ${highlight}, 0 4px 14px ${colorWithAlpha(ink, 0.08)}`;

  const ghostHoverBg = colorWithAlpha(accent, isDark ? 0.18 : 0.15);

  const rangeTrack = colorWithAlpha(ink, isDark ? 0.2 : 0.18);
  const rangeFill = colorWithAlpha(accent, 0.86);
  const rangeThumb = isDark ? mixHexColors(accent, '#ffffff', 0.22) : accent;
  const rangeThumbBorder = isDark ? surface : '#ffffff';
  const rangeThumbShadow = isDark
    ? `0 0 10px ${colorWithAlpha(accent, 0.52)}`
    : `0 2px 8px ${colorWithAlpha(ink, 0.28)}`;

  const switchBg = colorWithAlpha(ink, isDark ? 0.24 : 0.2);
  const switchThumb = isDark ? mixHexColors(ink, '#ffffff', 0.35) : '#ffffff';

  const scrollThumb = colorWithAlpha(ink, isDark ? 0.26 : 0.28);
  const scrollThumbHover = colorWithAlpha(ink, isDark ? 0.44 : 0.46);
  const scrollTrack = colorWithAlpha(ink, 0.06);

  const selectOptionHover = colorWithAlpha(accent, isDark ? 0.24 : 0.19);
  const selectOptionSelected = colorWithAlpha(accent, isDark ? 0.34 : 0.29);
  const disabledBg = colorWithAlpha(surfaceMuted, isDark ? 0.34 : 0.38);
  const disabledText = colorWithAlpha(ink, 0.44);

  /* Card wall overlays always anchor on a deep theme-tinted tone so white cover typography remains legible. */
  const cardDarkBase = isDark ? bgPage : mixHexColors(ink, '#081018', 0.32);
  const cardShadeTop = colorWithAlpha(cardDarkBase, 0.18);
  const cardShadeMid = colorWithAlpha(cardDarkBase, 0.06);
  const cardShadeBottom = colorWithAlpha(cardDarkBase, 0.84);
  const cardCopySub = colorWithAlpha(mixHexColors('#ffffff', accent, 0.18), 0.84);
  const cardBadgeBg = colorWithAlpha(cardDarkBase, 0.66);
  const cardBadgeInk = '#ffffff';

  /* Focus preview & lyric poster adapt to both dark and light Folia theme poles with translucent glass controls. */
  const focusInk = ink;
  const focusInkSecondary = inkSecondary;
  const focusInkMuted = inkMuted;
  const focusTextShadow = isDark
    ? '0 2px 14px rgba(0, 0, 0, 0.52)'
    : `0 1px 10px ${colorWithAlpha(bgPage, 0.84)}`;
  const focusScrimTop = colorWithAlpha(bgPage, isDark ? 0.44 : 0.56);
  const focusScrimMid = colorWithAlpha(bgPage, isDark ? 0.14 : 0.22);
  const focusScrimBottom = colorWithAlpha(bgPage, isDark ? 0.9 : 0.9);
  const lyricScrimTop = colorWithAlpha(bgPage, isDark ? 0.74 : 0.82);
  const lyricScrimMid = colorWithAlpha(bgPage, isDark ? 0.6 : 0.72);
  const lyricScrimBottom = colorWithAlpha(bgPage, isDark ? 0.88 : 0.9);
  const focusControlBg = colorWithAlpha(surface, isDark ? 0.38 : 0.46);
  const focusControlBorder = colorWithAlpha(borderBase, isDark ? 0.22 : 0.2);
  const focusControlHoverBg = colorWithAlpha(accent, isDark ? 0.32 : 0.26);
  const focusProgressTrack = colorWithAlpha(ink, isDark ? 0.22 : 0.18);
  const focusElevation = isDark
    ? `0 22px 54px ${colorWithAlpha(bgPage, 0.72)}`
    : `0 22px 54px ${colorWithAlpha(ink, 0.24)}`;

  const portalVars: Record<string, string> = {
    '--music-bg-page': bgPage,
    '--music-surface-solid': surface,
    '--music-surface-muted-solid': surfaceMuted,
    '--music-ink': ink,
    '--music-ink-secondary': inkSecondary,
    '--music-ink-muted': inkMuted,
    '--music-ink-subtle': inkSubtle,
    '--music-accent': accent,
    '--music-accent-hover': accentHover,
    '--music-accent-ink': accentInk,
    '--music-accent-text': actionText,
    '--music-accent-rgb': accentRgb,
    '--music-ambient-a': ambientPrimary,
    '--music-ambient-b': ambientSecondary,
    '--music-acrylic-filter': acrylicFilter,
    '--music-control-acrylic-filter': controlAcrylicFilter,
    '--music-acrylic-canvas': acrylicCanvas,
    '--music-surface-base': surfaceBase,
    '--music-surface-base-muted': surfaceBaseMuted,
    '--music-surface-panel': surfacePanel,
    '--music-surface-panel-muted': surfacePanelMuted,
    '--music-surface-elevated': surfaceElevated,
    '--music-surface-strong': surfaceStrong,
    '--music-surface-input': surfaceInput,
    '--music-border': border,
    '--music-border-accent': borderAccent,
    '--music-border-accent-soft': borderAccentSoft,
    '--music-highlight': highlight,
    '--music-panel-shadow': panelShadow,
    '--music-panel-shadow-hover': panelShadowHover,
    '--music-popover-shadow': popoverShadow,
    '--music-hover-bg': hoverBg,
    '--music-active-bg': activeBg,
    '--music-focus-ring-color': focusRingColor,
    '--music-button-primary-bg': primaryBtnBg,
    '--music-button-primary-hover-bg': primaryBtnHoverBg,
    '--music-button-primary-text': actionText,
    '--music-button-primary-border': primaryBtnBorder,
    '--music-button-primary-shadow': primaryBtnShadow,
    '--music-button-secondary-bg': secondaryBtnBg,
    '--music-button-secondary-hover-bg': secondaryBtnHoverBg,
    '--music-button-secondary-border': secondaryBtnBorder,
    '--music-button-secondary-hover-border': secondaryBtnHoverBorder,
    '--music-button-secondary-shadow': secondaryBtnShadow,
    '--music-ghost-hover-bg': ghostHoverBg,
    '--music-range-track': rangeTrack,
    '--music-range-fill': rangeFill,
    '--music-range-thumb': rangeThumb,
    '--music-range-thumb-border': rangeThumbBorder,
    '--music-range-thumb-shadow': rangeThumbShadow,
    '--music-switch-bg': switchBg,
    '--music-switch-thumb': switchThumb,
    '--music-scroll-thumb': scrollThumb,
    '--music-scroll-thumb-hover': scrollThumbHover,
    '--music-scroll-track': scrollTrack,
    '--music-select-option-hover': selectOptionHover,
    '--music-select-option-selected': selectOptionSelected,
    '--music-disabled-bg': disabledBg,
    '--music-disabled-text': disabledText,
    '--music-card-shade-top': cardShadeTop,
    '--music-card-shade-mid': cardShadeMid,
    '--music-card-shade-bottom': cardShadeBottom,
    '--music-card-copy-sub': cardCopySub,
    '--music-card-badge-bg': cardBadgeBg,
    '--music-card-badge-ink': cardBadgeInk,
    '--music-focus-ink': focusInk,
    '--music-focus-ink-secondary': focusInkSecondary,
    '--music-focus-ink-muted': focusInkMuted,
    '--music-focus-text-shadow': focusTextShadow,
    '--music-focus-scrim-top': focusScrimTop,
    '--music-focus-scrim-mid': focusScrimMid,
    '--music-focus-scrim-bottom': focusScrimBottom,
    '--music-lyric-scrim-top': lyricScrimTop,
    '--music-lyric-scrim-mid': lyricScrimMid,
    '--music-lyric-scrim-bottom': lyricScrimBottom,
    '--music-focus-control-bg': focusControlBg,
    '--music-focus-control-border': focusControlBorder,
    '--music-focus-control-hover-bg': focusControlHoverBg,
    '--music-focus-progress-track': focusProgressTrack,
    '--music-focus-elevation': focusElevation,
  };

  const pageVars: Record<string, string> = {
    ...portalVars,
    '--theme-ink': ink,
    '--theme-ink-secondary': inkSecondary,
    '--theme-ink-muted': inkMuted,
    '--theme-ink-subtle': inkSubtle,
    '--theme-primary-bg': accent,
    '--theme-action-bg': primaryBtnBg,
    '--theme-action-hover': primaryBtnHoverBg,
    '--theme-action-text': actionText,
    '--theme-surface-page': bgPage,
    '--theme-surface': surface,
    '--theme-surface-muted': surfaceMuted,
    '--theme-border': border,
    '--primary-color': accent,
    '--primary-rgb': accentRgb,
    '--ui-primary-color': accent,
    '--ui-text-primary': ink,
    '--ui-text-secondary': inkSecondary,
    '--ui-text-tertiary': inkMuted,
    '--ui-text-muted': inkMuted,
    '--ui-text-subtle': inkSubtle,
    '--ui-surface-base': surfaceBase,
    '--ui-surface-base-muted': surfaceBaseMuted,
    '--ui-surface-panel': surfacePanel,
    '--ui-surface-panel-muted': surfacePanelMuted,
    '--ui-surface-glass': surfacePanel,
    '--ui-surface-glass-strong': surfaceElevated,
    '--ui-surface-dialog': surfaceStrong,
    '--ui-menu-bg': surfaceElevated,
    '--ui-acrylic-filter': acrylicFilter,
    '--ui-acrylic-inset': surfacePanelMuted,
    '--ui-border-subtle': border,
    '--ui-border-accent': borderAccent,
    '--ui-border-accent-soft': borderAccentSoft,
    '--ui-panel-shadow': panelShadow,
    '--ui-panel-shadow-hover': panelShadowHover,
    '--ui-focus-ring-color': focusRingColor,
    '--ui-card-bg': surfacePanel,
    '--ui-card-border': border,
    '--ui-card-shadow': panelShadow,
    '--ui-card-shadow-hover': panelShadowHover,
    '--ui-button-primary-bg': primaryBtnBg,
    '--ui-button-primary-hover-bg': primaryBtnHoverBg,
    '--ui-button-primary-text': actionText,
    '--ui-button-primary-border': primaryBtnBorder,
    '--ui-button-primary-shadow': primaryBtnShadow,
    '--ui-button-secondary-bg': secondaryBtnBg,
    '--ui-button-secondary-hover-bg': secondaryBtnHoverBg,
    '--ui-button-secondary-text': ink,
    '--ui-button-secondary-border': secondaryBtnBorder,
    '--ui-button-secondary-hover-border': secondaryBtnHoverBorder,
    '--ui-button-secondary-shadow': secondaryBtnShadow,
    '--ui-button-ghost-bg': 'transparent',
    '--ui-button-ghost-text': inkSecondary,
    '--ui-button-ghost-hover-bg': ghostHoverBg,
    '--ui-button-ghost-hover-text': ink,
    '--ui-icon-button-text': inkSecondary,
    '--ui-icon-button-hover-text': ink,
    '--ui-icon-button-hover-bg': ghostHoverBg,
    '--ui-icon-button-secondary-bg': secondaryBtnBg,
    '--ui-icon-button-secondary-hover-bg': secondaryBtnHoverBg,
    '--ui-icon-button-secondary-text': ink,
    '--ui-icon-button-secondary-border': secondaryBtnBorder,
    '--ui-icon-button-secondary-hover-border': secondaryBtnHoverBorder,
    '--ui-input-bg': surfaceInput,
    '--ui-input-border': border,
    '--ui-input-text': ink,
    '--ui-input-placeholder': inkSubtle,
    '--ui-input-focus-border': borderAccent,
    '--ui-input-disabled-bg': disabledBg,
    '--ui-input-disabled-text': disabledText,
    '--ui-select-bg': surfaceInput,
    '--ui-select-border': border,
    '--ui-select-text': ink,
    '--ui-select-arrow': inkMuted,
    '--ui-select-focus-border': borderAccent,
    '--ui-select-hover-border': borderAccentSoft,
    '--ui-select-placeholder': inkSubtle,
    '--ui-select-disabled-bg': disabledBg,
    '--ui-select-disabled-text': disabledText,
    '--ui-select-dropdown-bg': surfaceStrong,
    '--ui-select-dropdown-border': border,
    '--ui-select-dropdown-shadow': popoverShadow,
    '--ui-select-option-hover-bg': selectOptionHover,
    '--ui-select-option-selected-bg': selectOptionSelected,
    '--ui-select-option-selected-text': ink,
    '--ui-select-option-disabled-text': disabledText,
    '--ui-scrollbar-thumb-color': scrollThumb,
    '--ui-scrollbar-thumb-hover-color': scrollThumbHover,
    '--ui-scrollbar-track-color': scrollTrack,
    '--gt-color-surface': surfacePanel,
    '--gt-color-surface-muted': surfacePanelMuted,
    '--gt-color-text': ink,
    '--gt-color-text-muted': inkMuted,
    '--gt-color-text-subtle': inkSubtle,
    '--gt-color-primary': accentInk,
    '--gt-color-primary-hover': accentHover,
    '--gt-color-primary-action': primaryBtnBg,
    '--gt-color-primary-action-hover': primaryBtnHoverBg,
    '--gt-color-primary-action-text': actionText,
    '--gt-color-border': border,
    '--gt-range-track-background': rangeTrack,
    '--gt-range-fill-background': rangeFill,
    '--gt-range-thumb-background': rangeThumb,
    '--gt-range-thumb-border-color': rangeThumbBorder,
    '--gt-range-thumb-shadow': rangeThumbShadow,
    '--gt-switch-background': switchBg,
    '--gt-switch-thumb-background': switchThumb,
    '--gt-dialog-header-background': surfacePanelMuted,
    '--gt-dialog-footer-background': surfacePanelMuted,
    '--gt-dialog-header-border': borderAccentSoft,
    '--gt-dialog-footer-border': borderAccentSoft,
  };

  return {
    portalVars,
    pageVars,
    swatches: [bgPage, accent, inkMuted],
  };
}
