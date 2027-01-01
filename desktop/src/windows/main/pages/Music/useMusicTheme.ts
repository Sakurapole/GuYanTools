import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from 'vue';
import { useLocalStorage } from '@vueuse/core';
import type { MusicVisualizerThemeSnapshot } from '@/contracts/music_visualizer';
import type { DualTheme, Theme } from '../../music/visualizers/folia/types';
import {
  buildFoliaDualTheme,
  detectHostDaylight,
  extractFoliaCoverPalette,
  normalizeThemeSampleUrl,
  peekCachedFoliaCoverPalette,
} from '../../music/visualizers/folia_bridge/folia_theme';
import { resolveMusicFallbackArtwork } from './musicArtworkFallback';
import { buildMusicAcrylicTokens, formatFoliaThemeDisplayName } from './musicThemeTokens';

const DYNAMIC_THEME_STORAGE_KEY = 'music.foliaTheme.enabled.v1';

export interface MusicThemeSourceInput {
  readonly seed: string;
  readonly coverUrl?: string;
  readonly label?: string;
}

export interface MusicThemeContext {
  readonly enabled: Ref<boolean>;
  readonly isDaylight: Readonly<Ref<boolean>>;
  readonly variant: Readonly<Ref<number>>;
  readonly extracting: Readonly<Ref<boolean>>;
  readonly sourceLabel: ComputedRef<string>;
  readonly dualTheme: ComputedRef<DualTheme>;
  readonly activeTheme: ComputedRef<Theme>;
  readonly displayName: ComputedRef<string>;
  readonly description: ComputedRef<string>;
  readonly coverColors: Readonly<Ref<readonly string[]>>;
  readonly representativeColors: Readonly<Ref<readonly string[]>>;
  readonly swatches: ComputedRef<readonly [string, string, string]>;
  readonly pageStyle: ComputedRef<Record<string, string>>;
  readonly visualizerThemeSnapshot: ComputedRef<MusicVisualizerThemeSnapshot | null>;
  setEnabled(value: boolean): void;
  toggleEnabled(): void;
  regenerate(): void;
  resetVariant(): void;
}

export const MUSIC_THEME_KEY: InjectionKey<MusicThemeContext> = Symbol('music-theme');

function readInitialEnabled(): boolean {
  try {
    const saved = localStorage.getItem(DYNAMIC_THEME_STORAGE_KEY);
    if (saved === 'false') return false;
  } catch {
    // Ignore storage access restrictions.
  }
  return true;
}

function persistEnabled(value: boolean): void {
  try {
    localStorage.setItem(DYNAMIC_THEME_STORAGE_KEY, value ? 'true' : 'false');
  } catch {
    // Ignore storage quota or sandbox errors.
  }
}

/**
 * Manage Folia-powered cover color extraction and acrylic theme tokens for the Music page.
 * Syncs portal tokens onto documentElement only while the Music page is active.
 */
export function useMusicTheme(source: ComputedRef<MusicThemeSourceInput>): MusicThemeContext {
  const enabled = ref(readInitialEnabled());
  const isDaylight = ref(detectHostDaylight());
  const extracting = ref(false);
  const pageActive = ref(false);
  const coverColors = shallowRef<readonly string[]>([]);
  const representativeColors = shallowRef<readonly string[]>([]);

  let extractionSeq = 0;
  let hostObserver: MutationObserver | undefined;
  let syncedPortalKeys: string[] = [];

  const resolvedSource = computed(() => {
    const raw = source.value;
    const seed = raw.seed || 'guyantools-music';
    const sampleUrl = raw.coverUrl
      ? normalizeThemeSampleUrl(raw.coverUrl)
      : resolveMusicFallbackArtwork(seed);
    return {
      seed,
      coverUrl: raw.coverUrl,
      sampleUrl,
      label: raw.label || '默认封面',
    };
  });

  const sourceLabel = computed(() => resolvedSource.value.label);
  const variant = useLocalStorage(
    () => `music.foliaTheme.variant.v1.${resolvedSource.value.seed}`,
    0,
    {
      writeDefaults: false,
      flush: 'sync',
      serializer: {
        read: (raw) => (Number.isSafeInteger(Number(raw)) && Number(raw) >= 0 ? Number(raw) : 0),
        write: String,
      },
    }
  );

  watch(
    () => `${resolvedSource.value.seed}|${resolvedSource.value.sampleUrl ?? ''}`,
    () => {
      const sampleUrl = resolvedSource.value.sampleUrl;
      const seq = ++extractionSeq;
      if (!sampleUrl) {
        coverColors.value = [];
        representativeColors.value = [];
        extracting.value = false;
        return;
      }

      const cached = peekCachedFoliaCoverPalette(sampleUrl);
      if (cached) {
        coverColors.value = cached.themeColors;
        representativeColors.value = cached.representativeColors;
        extracting.value = false;
        return;
      }

      coverColors.value = [];
      representativeColors.value = [];
      extracting.value = true;
      void extractFoliaCoverPalette(sampleUrl, 5).then((palette) => {
        if (seq !== extractionSeq) return;
        coverColors.value = palette.themeColors;
        representativeColors.value = palette.representativeColors;
        extracting.value = false;
      });
    },
    { immediate: true }
  );

  const dualTheme = computed<DualTheme>(() =>
    buildFoliaDualTheme(resolvedSource.value.seed, coverColors.value, variant.value)
  );

  const activeTheme = computed<Theme>(() =>
    isDaylight.value ? dualTheme.value.light : dualTheme.value.dark
  );

  const displayName = computed(() =>
    enabled.value ? formatFoliaThemeDisplayName(activeTheme.value.name) : '应用默认'
  );

  const description = computed(() => activeTheme.value.description ?? '');

  const derivedTokens = computed(() =>
    buildMusicAcrylicTokens({
      theme: activeTheme.value,
      isDaylight: isDaylight.value,
      coverColors: coverColors.value,
      representativeColors: representativeColors.value,
    })
  );

  const swatches = computed<readonly [string, string, string]>(() => derivedTokens.value.swatches);

  const pageStyle = computed<Record<string, string>>(() =>
    enabled.value ? derivedTokens.value.pageVars : {}
  );

  const visualizerThemeSnapshot = computed<MusicVisualizerThemeSnapshot | null>(() => {
    if (!enabled.value) return null;
    const current = activeTheme.value;
    return {
      name: current.name,
      description: current.description,
      backgroundColor: current.backgroundColor,
      primaryColor: current.primaryColor,
      accentColor: current.accentColor,
      secondaryColor: current.secondaryColor,
      coverColors: coverColors.value,
      representativeColors: representativeColors.value,
      isDaylight: isDaylight.value,
      variant: variant.value,
    };
  });

  function clearPortalTokens(): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.removeAttribute('data-music-theme');
    for (const key of syncedPortalKeys) {
      root.style.removeProperty(key);
    }
    syncedPortalKeys = [];
  }

  function syncPortalTokens(): void {
    if (typeof document === 'undefined') return;
    if (!pageActive.value) {
      clearPortalTokens();
      return;
    }
    const root = document.documentElement;
    if (!enabled.value) {
      root.setAttribute('data-music-theme', 'acrylic');
      for (const key of syncedPortalKeys) {
        root.style.removeProperty(key);
      }
      syncedPortalKeys = [];
      return;
    }

    root.setAttribute('data-music-theme', 'active');
    const nextVars = derivedTokens.value.portalVars;
    const nextKeys = Object.keys(nextVars);
    for (const oldKey of syncedPortalKeys) {
      if (!(oldKey in nextVars)) {
        root.style.removeProperty(oldKey);
      }
    }
    for (const key of nextKeys) {
      root.style.setProperty(key, nextVars[key]);
    }
    syncedPortalKeys = nextKeys;
  }

  watch([pageActive, enabled, derivedTokens], syncPortalTokens, { immediate: true });

  function startHostObserver(): void {
    isDaylight.value = detectHostDaylight();
    if (
      hostObserver ||
      typeof MutationObserver === 'undefined' ||
      typeof document === 'undefined'
    ) {
      return;
    }
    hostObserver = new MutationObserver(() => {
      isDaylight.value = detectHostDaylight();
    });
    hostObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
  }

  function stopHostObserver(): void {
    hostObserver?.disconnect();
    hostObserver = undefined;
  }

  function activate(): void {
    pageActive.value = true;
    startHostObserver();
    syncPortalTokens();
  }

  function deactivate(): void {
    pageActive.value = false;
    stopHostObserver();
    clearPortalTokens();
  }

  function setEnabled(value: boolean): void {
    enabled.value = value;
    persistEnabled(value);
  }

  function toggleEnabled(): void {
    setEnabled(!enabled.value);
  }

  function regenerate(): void {
    if (!enabled.value) {
      setEnabled(true);
    }
    variant.value += 1;
  }

  function resetVariant(): void {
    if (!enabled.value) {
      setEnabled(true);
    }
    variant.value = 0;
  }

  onMounted(activate);
  onActivated(activate);
  onDeactivated(deactivate);
  onBeforeUnmount(deactivate);

  return {
    enabled,
    isDaylight,
    variant,
    extracting,
    sourceLabel,
    dualTheme,
    activeTheme,
    displayName,
    description,
    coverColors,
    representativeColors,
    swatches,
    pageStyle,
    visualizerThemeSnapshot,
    setEnabled,
    toggleEnabled,
    regenerate,
    resetVariant,
  };
}
