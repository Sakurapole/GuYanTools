// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import {
  getContrastRatio,
  getHueDistance,
  hexToHsl,
  hexToOklch,
} from '../../music/visualizers/folia/utils/themeColorMath';
import {
  buildFoliaDualTheme,
  extractFoliaPaletteFromPixels,
  normalizeThemeSampleUrl,
  resetFoliaThemeCache,
} from '../../music/visualizers/folia_bridge/folia_theme';
import MusicThemePopover from './MusicThemePopover.vue';
import {
  buildMusicAcrylicTokens,
  formatFoliaThemeDisplayName,
  resolveContrastingActionInk,
} from './musicThemeTokens';
import { MUSIC_THEME_KEY, useMusicTheme, type MusicThemeSourceInput } from './useMusicTheme';

function makeSolidPixels(
  primary: [number, number, number],
  secondary: [number, number, number],
  totalPixels = 2500
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(totalPixels * 4);
  const split = Math.floor(totalPixels * 0.72);
  for (let i = 0; i < totalPixels; i += 1) {
    const [r, g, b] = i < split ? primary : secondary;
    const offset = i * 4;
    data[offset] = r;
    data[offset + 1] = g;
    data[offset + 2] = b;
    data[offset + 3] = 255;
  }
  return data;
}

describe('Folia cover color extraction and acrylic token derivation', () => {
  afterEach(() => {
    resetFoliaThemeCache();
    localStorage.clear();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-music-theme');
    document.documentElement.removeAttribute('style');
  });

  it('extracts identity and representative colors from pixel buffers and normalizes sample URLs', () => {
    const pixels = makeSolidPixels([214, 72, 92], [44, 138, 196]);
    const palette = extractFoliaPaletteFromPixels(pixels, 5);

    expect(palette.themeColors.length).toBeGreaterThanOrEqual(2);
    expect(palette.representativeColors.length).toBeGreaterThanOrEqual(2);
    expect(palette.themeColors[0]).toMatch(/^#[0-9a-f]{6}$/i);

    expect(normalizeThemeSampleUrl('https://p1.music.126.net/abc/cover.jpg')).toBe(
      'https://p1.music.126.net/abc/cover.jpg?param=160y160'
    );
    expect(normalizeThemeSampleUrl('https://p1.music.126.net/abc/cover.jpg?param=420y420')).toBe(
      'https://p1.music.126.net/abc/cover.jpg?param=420y420'
    );
  });

  it('generates deterministic Folia dual themes with variant regeneration and accessible button contrast', () => {
    const coverColors = ['#d6485c', '#2c8ac4', '#f4b961'];
    const base = buildFoliaDualTheme('netease:100', coverColors, 0);
    const same = buildFoliaDualTheme('netease:100', coverColors, 0);
    const nextVariant = buildFoliaDualTheme('netease:100', coverColors, 1);

    expect(base.dark.accentColor).toBe(same.dark.accentColor);
    expect(base.light.backgroundColor).toBe(same.light.backgroundColor);
    expect(
      base.dark.backgroundColor !== nextVariant.dark.backgroundColor ||
        base.dark.accentColor !== nextVariant.dark.accentColor
    ).toBe(true);

    expect(formatFoliaThemeDisplayName('雾蓝夜色 Built-in')).toBe('雾蓝夜色');

    for (const accent of ['#facc15', '#1e3a8a', '#66ccff', '#e11d48', '#10b981']) {
      const ink = resolveContrastingActionInk(accent, '#112230', '#f5fbff');
      expect(getContrastRatio(ink, accent)).toBeGreaterThanOrEqual(4.5);
    }

    const darkTokens = buildMusicAcrylicTokens({
      theme: base.dark,
      isDaylight: false,
      coverColors,
      representativeColors: coverColors,
    });
    const lightTokens = buildMusicAcrylicTokens({
      theme: base.light,
      isDaylight: true,
      coverColors,
      representativeColors: coverColors,
    });

    expect(darkTokens.portalVars['--music-acrylic-filter']).toContain('blur(');
    expect(lightTokens.portalVars['--music-acrylic-filter']).toContain('blur(');
    expect(darkTokens.portalVars['--music-control-acrylic-filter']).toContain('blur(');
    expect(lightTokens.portalVars['--music-control-acrylic-filter']).toContain('blur(');
    expect(darkTokens.pageVars['--primary-color']).toBe(base.dark.accentColor);
    expect(lightTokens.pageVars['--primary-color']).toBe(base.light.accentColor);

    /* Ensure buttons and surfaces stay translucent acrylic rather than opaque solid fills. */
    const readAlpha = (value: string) => {
      const match = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/.exec(value);
      return match ? Number(match[1]) : 1;
    };
    expect(readAlpha(darkTokens.pageVars['--ui-button-primary-bg'])).toBeLessThan(0.5);
    expect(readAlpha(lightTokens.pageVars['--ui-button-primary-bg'])).toBeLessThan(0.5);
    expect(readAlpha(darkTokens.pageVars['--ui-button-secondary-bg'])).toBeLessThan(0.45);
    expect(readAlpha(lightTokens.pageVars['--ui-button-secondary-bg'])).toBeLessThan(0.45);
    expect(readAlpha(darkTokens.portalVars['--music-surface-panel'])).toBeLessThan(0.5);
    expect(readAlpha(lightTokens.portalVars['--music-surface-panel'])).toBeLessThan(0.45);
    expect(readAlpha(darkTokens.portalVars['--music-surface-strong'])).toBeLessThan(0.7);
    expect(readAlpha(lightTokens.portalVars['--music-surface-strong'])).toBeLessThan(0.65);

    expect(darkTokens.pageVars['--gt-range-fill-background']).toBeTruthy();
    expect(darkTokens.portalVars['--music-focus-ink']).toBe(base.dark.primaryColor);
    expect(lightTokens.portalVars['--music-focus-ink']).toBe(base.light.primaryColor);
    expect(lightTokens.portalVars['--music-focus-scrim-bottom']).toContain('rgba(');
    expect(lightTokens.portalVars['--music-card-shade-bottom']).toContain('rgba(');
    expect(
      getContrastRatio(lightTokens.portalVars['--music-focus-ink'], base.light.backgroundColor)
    ).toBeGreaterThanOrEqual(7);
    expect(
      getContrastRatio(darkTokens.portalVars['--music-focus-ink'], base.dark.backgroundColor)
    ).toBeGreaterThanOrEqual(7);
    expect(darkTokens.swatches).toHaveLength(3);
  });

  it('keeps generated theme roles faithful to extracted cover hues across variants', () => {
    const skyBlueCover = ['#4cc9f0', '#5383be', '#7d99bc', '#a5d8f3', '#9bb9cb'];
    const coverHues = skyBlueCover.map((hex) => hexToHsl(hex)!.h);
    const minCoverHueGap = (hex: string) => {
      const hsl = hexToHsl(hex)!;
      return Math.min(...coverHues.map((hue) => getHueDistance(hsl.h, hue)));
    };

    const lightAccents = new Set<string>();
    const lightBackgrounds = new Set<string>();

    for (let variant = 0; variant < 16; variant += 1) {
      const pair = buildFoliaDualTheme('netease:butterfly', skyBlueCover, variant);
      lightAccents.add(pair.light.accentColor);
      lightBackgrounds.add(pair.light.backgroundColor);

      for (const theme of [pair.light, pair.dark]) {
        expect(getContrastRatio(theme.primaryColor, theme.backgroundColor)).toBeGreaterThanOrEqual(
          9
        );
        expect(
          getContrastRatio(theme.secondaryColor, theme.backgroundColor)
        ).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(theme.accentColor, theme.backgroundColor)).toBeGreaterThanOrEqual(
          3.2
        );

        // Background, primary, accent, and secondary must stay in the cover's blue family
        // instead of rotating into complementary amber/brown or interpolated forest green.
        expect(minCoverHueGap(theme.backgroundColor)).toBeLessThanOrEqual(24);
        expect(minCoverHueGap(theme.accentColor)).toBeLessThanOrEqual(32);
        expect(minCoverHueGap(theme.secondaryColor)).toBeLessThanOrEqual(32);
      }

      // Light-mode background retains a subtle visible tint from the vivid blue cover.
      expect(hexToHsl(pair.light.backgroundColor)!.s).toBeGreaterThanOrEqual(0.08);
    }

    expect(lightAccents.size).toBeGreaterThanOrEqual(4);
    expect(lightBackgrounds.size).toBeGreaterThanOrEqual(4);

    // Near-neutral gray swatches inside a blue cover must not hijack the accent into orange/brown.
    const blueWithWarmGray = ['#4cc9f0', '#5383be', '#d8d5d0'];
    for (let variant = 0; variant < 12; variant += 1) {
      const pair = buildFoliaDualTheme('netease:clouds', blueWithWarmGray, variant);
      expect(getHueDistance(hexToHsl(pair.light.accentColor)!.h, 205)).toBeLessThanOrEqual(36);
      expect(getHueDistance(hexToHsl(pair.dark.accentColor)!.h, 205)).toBeLessThanOrEqual(36);
    }

    // Multi-hue covers keep every role anchored to real extracted artwork hues.
    const multiHueCover = ['#d6485c', '#2c8ac4', '#f4b961'];
    const multiHues = multiHueCover.map((hex) => hexToHsl(hex)!.h);
    const minMultiGap = (hex: string) => {
      const hsl = hexToHsl(hex)!;
      return Math.min(...multiHues.map((hue) => getHueDistance(hsl.h, hue)));
    };
    for (let variant = 0; variant < 8; variant += 1) {
      const pair = buildFoliaDualTheme('netease:duotone', multiHueCover, variant);
      expect(minMultiGap(pair.light.backgroundColor)).toBeLessThanOrEqual(28);
      expect(minMultiGap(pair.light.accentColor)).toBeLessThanOrEqual(36);
      expect(minMultiGap(pair.light.secondaryColor)).toBeLessThanOrEqual(28);
      expect(minMultiGap(pair.dark.accentColor)).toBeLessThanOrEqual(36);
    }

    // Pure grayscale covers remain clean monochrome without fabricating saturated colors.
    const grayscaleCover = ['#1e1e1e', '#7a7a7a', '#dcdcdc'];
    for (let variant = 0; variant < 4; variant += 1) {
      const pair = buildFoliaDualTheme('local:mono', grayscaleCover, variant);
      expect(hexToOklch(pair.light.accentColor)!.C).toBeLessThanOrEqual(0.035);
      expect(hexToOklch(pair.dark.accentColor)!.C).toBeLessThanOrEqual(0.035);
    }
  });

  it('syncs portal tokens to documentElement while active, reacts to mode/variant changes, and cleans up on unmount', async () => {
    document.documentElement.classList.add('dark');
    const source = ref<MusicThemeSourceInput>({ seed: 'local:theme-test' });
    let exposed: ReturnType<typeof useMusicTheme> | undefined;

    const Harness = defineComponent({
      setup() {
        exposed = useMusicTheme(
          // Keep source reactive across updates.
          // eslint-disable-next-line vue/no-ref-object-reactivity-loss
          {
            get value() {
              return source.value;
            },
          } as never
        );
        return () => h('div', { style: exposed!.pageStyle.value }, exposed!.displayName.value);
      },
    });

    const wrapper: VueWrapper = mount(Harness);
    await nextTick();

    expect(document.documentElement.getAttribute('data-music-theme')).toBe('active');
    expect(document.documentElement.style.getPropertyValue('--music-accent')).toBe(
      exposed!.activeTheme.value.accentColor
    );

    const initialVariant = exposed!.variant.value;
    exposed!.regenerate();
    await nextTick();
    expect(exposed!.variant.value).toBe(initialVariant + 1);
    expect(exposed!.visualizerThemeSnapshot.value?.variant).toBe(initialVariant + 1);

    exposed!.resetVariant();
    await nextTick();
    expect(exposed!.variant.value).toBe(0);

    exposed!.regenerate();
    await nextTick();
    expect(exposed!.variant.value).toBe(1);
    source.value = { seed: 'local:other' };
    await nextTick();
    expect(exposed!.variant.value).toBe(0);
    source.value = { seed: 'local:theme-test' };
    await nextTick();
    expect(exposed!.variant.value).toBe(1);

    exposed!.setEnabled(false);
    await nextTick();
    expect(localStorage.getItem('music.foliaTheme.enabled.v1')).toBe('false');
    expect(document.documentElement.getAttribute('data-music-theme')).toBe('acrylic');
    expect(document.documentElement.style.getPropertyValue('--music-accent')).toBe('');
    expect(exposed!.pageStyle.value).toEqual({});
    expect(exposed!.visualizerThemeSnapshot.value).toBeNull();

    exposed!.toggleEnabled();
    await nextTick();
    expect(document.documentElement.getAttribute('data-music-theme')).toBe('active');

    document.documentElement.classList.remove('dark');
    document.documentElement.classList.add('light');
    await nextTick();
    // Wait a microtask for MutationObserver delivery.
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 0));
    expect(exposed!.isDaylight.value).toBe(true);
    expect(exposed!.activeTheme.value.backgroundColor).toBe(
      exposed!.dualTheme.value.light.backgroundColor
    );

    wrapper.unmount();
    expect(document.documentElement.hasAttribute('data-music-theme')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--music-accent')).toBe('');
    const reopened = mount(Harness);
    expect(exposed!.variant.value).toBe(1);
    exposed!.resetVariant();
    reopened.unmount();
    const reset = mount(Harness);
    expect(exposed!.variant.value).toBe(0);
    reset.unmount();
  });

  it('renders MusicThemePopover with extracted and generated palettes and supports regeneration', async () => {
    document.documentElement.classList.add('dark');
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    const source = ref<MusicThemeSourceInput>({
      seed: 'netease:popover-test',
      label: '星尘曲目',
    });

    const Host = defineComponent({
      setup() {
        const theme = useMusicTheme({
          get value() {
            return source.value;
          },
        } as never);
        return { theme };
      },
      provide() {
        return { [MUSIC_THEME_KEY as symbol]: this.theme };
      },
      render() {
        return h(MusicThemePopover, {
          open: true,
          anchor,
          onRegenerate: () => this.theme.regenerate(),
        });
      },
    });

    const wrapper = mount(Host, {
      global: {
        stubs: {
          UiButton: {
            emits: ['click'],
            template: '<button class="stub-btn" @click="$emit(\'click\')"><slot /></button>',
          },
          UiIconButton: {
            emits: ['click'],
            template: '<button class="stub-icon-btn" @click="$emit(\'click\')"><slot /></button>',
          },
          UiSwitch: {
            props: ['modelValue'],
            emits: ['update:modelValue'],
            template:
              '<input class="stub-switch" type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />',
          },
        },
      },
    });
    await nextTick();

    const popover = document.body.querySelector('.music-theme-popover');
    expect(popover).not.toBeNull();
    expect(popover!.textContent).toContain('来源 · 星尘曲目');
    expect(popover!.querySelectorAll('.music-theme-popover__role')).toHaveLength(4);

    const regenBtn = popover!.querySelector('button.stub-btn') as HTMLButtonElement;
    regenBtn.click();
    await nextTick();
    expect(popover!.textContent).toContain('变体 #2');

    wrapper.unmount();
    anchor.remove();
  });

  it('wires acrylic and Folia theme variables across all Music components and portal dialogs', () => {
    const musicDir = dirname(fileURLToPath(import.meta.url));
    const read = (file: string) => readFileSync(resolve(musicDir, file), 'utf8');

    expect(read('MusicPage.scss')).toContain('--music-acrylic-filter:');
    expect(read('MusicPage.scss')).toContain(':has(.music-themed-dialog)');
    expect(read('MusicPage.vue')).toContain('music-themed-dialog');
    expect(read('MusicPage.vue')).toContain('MusicThemePopover');
    expect(read('MusicPlaylistDialog.vue')).toContain('music-themed-dialog');
    expect(read('MusicAudioEffectsDialog.vue')).toContain('music-themed-dialog');
    expect(read('MusicAudioEffectsDialog.vue')).not.toContain('#2693cf');
    expect(read('MusicAudioEffectsDialog.vue')).not.toContain('#5ec0f3');
    expect(read('MusicControls.vue')).toContain('var(--music-acrylic-filter');
    expect(read('MusicStage.vue')).toContain('var(--music-acrylic-filter');
    expect(read('MusicPillarContent.vue')).toContain('var(--music-acrylic-filter');
    expect(read('MusicLibraryHome.vue')).toContain('var(--music-acrylic-filter');
    expect(read('MusicLibraryHome.vue')).toContain('var(--music-card-shade-bottom');
    expect(read('MusicSongFocusCard.vue')).toContain('var(--music-focus-ink');
    expect(read('MusicSongFocusCard.vue')).toContain('var(--music-accent');
    expect(read('MusicTrackList.vue')).toContain('var(--music-accent-ink');
    expect(read('MusicThemePopover.vue')).toContain('var(--music-acrylic-filter');

    const lyricsView = readFileSync(
      resolve(musicDir, '../../music/visualizers/lyrics/LyricsVisualizerView.vue'),
      'utf8'
    );
    expect(lyricsView).toContain('props.context.getTheme?.()');
    expect(lyricsView).toContain('--lyrics-accent');
  });
});
