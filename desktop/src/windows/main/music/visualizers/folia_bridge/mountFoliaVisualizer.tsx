import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useMotionValue } from 'framer-motion';
import type {
  MusicVisualizerContext,
  MusicVisualizerDefinition,
} from '@/contracts/music_visualizer';
import type { AudioBands, SubtitleContentMode } from '../folia/types';
import type { VisualizerSharedProps } from '../folia/components/visualizer/definition';
import type { VisualizerBackgroundConfig } from '../folia/components/visualizer/backgrounds/definition';
import VisualizerLumiere from '../folia/components/visualizer/lumiere/VisualizerLumiere';
import VisualizerNebbia from '../folia/components/visualizer/nebbia/VisualizerNebbia';
import VisualizerMetaphor from '../folia/components/visualizer/metaphor/VisualizerMetaphor';
import { DEFAULT_METAPHOR_TUNING } from '../folia/components/visualizer/metaphor/types';
import VisualizerPendolo from '../folia/components/visualizer/pendolo/VisualizerPendolo';
import VisualizerCappella from '../folia/components/visualizer/cappella/VisualizerCappella';
import { toFoliaLines } from './folia_lyrics';
import { DEFAULT_LYRICS_ICONS, detectHostDaylight, useFoliaSongTheme } from './folia_theme';
import './folia_tailwind.css';

export type FoliaVisualizerMode = 'lumiere' | 'nebbia' | 'metaphor' | 'pendolo' | 'cappella';

const DEFAULT_BACKGROUND_CONFIG: VisualizerBackgroundConfig = {
  common: {
    useCoverColorBg: true,
    opacity: 0.75,
    disableGeometricBackground: false,
    disableVignette: false,
  },
};

const EMPTY_SPECTRUM = new Uint8Array(64) as Uint8Array<ArrayBuffer>;

function toArrayBufferSpectrum(raw: Uint8Array | null): Uint8Array<ArrayBuffer> {
  if (!raw || raw.length === 0) {
    return EMPTY_SPECTRUM;
  }
  const copy = new Uint8Array(raw.length);
  copy.set(raw);
  return copy;
}

interface FoliaVisualizerHostProps {
  mode: FoliaVisualizerMode;
  context: MusicVisualizerContext;
}

const FoliaVisualizerHost: React.FC<FoliaVisualizerHostProps> = ({ mode, context }) => {
  const [snapshotVersion, setSnapshotVersion] = useState(0);
  const [isDaylight, setIsDaylight] = useState<boolean>(() => detectHostDaylight());
  const [currentLineIndex, setCurrentLineIndex] = useState<number>(() => context.getLineIndex());

  const currentTime = useMotionValue<number>(context.lyricTime.get());
  const audioPower = useMotionValue<number>(context.audio.getPower());
  const bass = useMotionValue<number>(context.audio.getBands().bass);
  const lowMid = useMotionValue<number>(context.audio.getBands().lowMid);
  const mid = useMotionValue<number>(context.audio.getBands().mid);
  const vocal = useMotionValue<number>(context.audio.getBands().vocal);
  const treble = useMotionValue<number>(context.audio.getBands().treble);
  const spectrum = useMotionValue<Uint8Array<ArrayBuffer>>(
    toArrayBufferSpectrum(context.audio.getSpectrum())
  );

  const audioBands = useMemo<AudioBands>(
    () => ({ bass, lowMid, mid, vocal, treble, spectrum }),
    [bass, lowMid, mid, vocal, treble, spectrum]
  );

  const lineIndexRef = useRef(currentLineIndex);
  lineIndexRef.current = currentLineIndex;

  // Trigger a snapshot refresh whenever the host reports song, lyric, or state changes.
  useEffect(() => {
    const syncSnapshot = () => {
      setSnapshotVersion((value) => value + 1);
      const nextIndex = context.getLineIndex();
      if (nextIndex !== lineIndexRef.current) {
        lineIndexRef.current = nextIndex;
        setCurrentLineIndex(nextIndex);
      }
    };
    const unsubscribeChange = context.onChange(syncSnapshot);
    const unsubscribeTime = context.onLyricTime((seconds) => {
      currentTime.set(seconds);
      const nextIndex = context.getLineIndex();
      if (nextIndex !== lineIndexRef.current) {
        lineIndexRef.current = nextIndex;
        setCurrentLineIndex(nextIndex);
      }
    });

    return () => {
      unsubscribeChange();
      unsubscribeTime();
    };
  }, [context, currentTime]);

  // Continuously mirror live clock and audio analysis into Framer Motion values.
  useEffect(() => {
    let rafId = 0;
    let active = true;

    const tick = () => {
      if (!active) return;
      currentTime.set(context.lyricTime.get());
      audioPower.set(context.audio.getPower());
      const bands = context.audio.getBands();
      bass.set(bands.bass);
      lowMid.set(bands.lowMid);
      mid.set(bands.mid);
      vocal.set(bands.vocal);
      treble.set(bands.treble);
      const rawSpectrum = context.audio.getSpectrum();
      if (rawSpectrum && rawSpectrum.length > 0) {
        const current = spectrum.get();
        if (current.length === rawSpectrum.length && current !== EMPTY_SPECTRUM) {
          current.set(rawSpectrum);
          spectrum.set(current);
        } else {
          spectrum.set(toArrayBufferSpectrum(rawSpectrum));
        }
      }

      const nextIndex = context.getLineIndex();
      if (nextIndex !== lineIndexRef.current) {
        lineIndexRef.current = nextIndex;
        setCurrentLineIndex(nextIndex);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [context, currentTime, audioPower, bass, lowMid, mid, vocal, treble, spectrum]);

  // Observe host light/dark theme attribute toggles on <html>.
  useEffect(() => {
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const observer = new MutationObserver(() => {
      setIsDaylight(detectHostDaylight());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => {
      observer.disconnect();
    };
  }, []);

  const song = context.song;
  const duration = context.getDuration();
  const paused = context.isPaused();
  const rawLines = context.lines;
  const staticMode = context.staticMode;
  const seed = song?.ref ?? 'guyantools-music';
  const coverUrl = song?.coverUrl;

  const lines = useMemo(
    () => toFoliaLines(rawLines, duration),
    [rawLines, duration, snapshotVersion]
  );

  const hasTranslation = useMemo(() => lines.some((line) => Boolean(line.translation)), [lines]);
  const hasRomanization = useMemo(() => lines.some((line) => Boolean(line.romanization)), [lines]);
  const subtitleContentMode: SubtitleContentMode =
    hasTranslation && hasRomanization
      ? 'both'
      : hasTranslation
        ? 'translation'
        : hasRomanization
          ? 'romanization'
          : 'none';

  const hostThemeSnapshot = context.getTheme?.() ?? null;
  const effectiveDaylight = hostThemeSnapshot ? hostThemeSnapshot.isDaylight : isDaylight;
  const fallbackTheme = useFoliaSongTheme(
    hostThemeSnapshot ? undefined : coverUrl,
    seed,
    effectiveDaylight,
    hostThemeSnapshot?.variant ?? 0
  );
  const theme = useMemo(() => {
    if (!hostThemeSnapshot) return fallbackTheme;
    return {
      ...fallbackTheme,
      name: hostThemeSnapshot.name,
      description: hostThemeSnapshot.description,
      backgroundColor: hostThemeSnapshot.backgroundColor,
      primaryColor: hostThemeSnapshot.primaryColor,
      accentColor: hostThemeSnapshot.accentColor,
      secondaryColor: hostThemeSnapshot.secondaryColor,
      lyricsIcons: fallbackTheme.lyricsIcons?.length
        ? fallbackTheme.lyricsIcons
        : [...DEFAULT_LYRICS_ICONS],
    };
  }, [fallbackTheme, hostThemeSnapshot]);
  const effectiveLineIndex =
    staticMode && context.staticLineIndex !== null ? context.staticLineIndex : currentLineIndex;

  const handleSeek = useCallback(
    (seconds: number) => {
      context.seek?.(seconds);
    },
    [context]
  );

  const songArtist = song ? song.artists.map((artist) => artist.name).join(' / ') : null;

  const sharedProps: VisualizerSharedProps = {
    currentTime,
    duration,
    currentLineIndex: effectiveLineIndex,
    lines,
    theme,
    isDaylight: effectiveDaylight,
    audioPower,
    audioBands,
    showText: true,
    songTitle: song?.title ?? null,
    songArtist,
    songAlbum: song?.album?.name ?? null,
    coverUrl: coverUrl ?? null,
    seed,
    paused,
    staticMode,
    visualizerOpacity: 1,
    background: DEFAULT_BACKGROUND_CONFIG,
    subtitleContentMode,
    onLyricLineSeek: context.seek ? handleSeek : undefined,
  };

  switch (mode) {
    case 'lumiere':
      return <VisualizerLumiere {...sharedProps} />;
    case 'nebbia':
      return <VisualizerNebbia {...sharedProps} />;
    case 'metaphor':
      return <VisualizerMetaphor {...sharedProps} metaphorTuning={DEFAULT_METAPHOR_TUNING} />;
    case 'pendolo':
      return <VisualizerPendolo {...sharedProps} />;
    case 'cappella':
      return <VisualizerCappella {...sharedProps} />;
  }
};

export interface CreateFoliaVisualizerOptions {
  id: FoliaVisualizerMode;
  label: string;
  order: number;
  interactive?: boolean;
}

/** Wrap an unmodified Folia React visualizer component as a GuYanTools MusicVisualizerDefinition. */
export function createFoliaVisualizerDefinition(
  options: CreateFoliaVisualizerOptions
): MusicVisualizerDefinition {
  return {
    id: options.id,
    label: options.label,
    order: options.order,
    interactive: options.interactive,
    mount(container: HTMLElement, context: MusicVisualizerContext): () => void {
      const mountEl = document.createElement('div');
      mountEl.style.width = '100%';
      mountEl.style.height = '100%';
      mountEl.style.position = 'relative';
      mountEl.style.overflow = 'hidden';
      container.appendChild(mountEl);

      const root: Root = createRoot(mountEl);
      root.render(<FoliaVisualizerHost mode={options.id} context={context} />);

      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        root.unmount();
        mountEl.remove();
      };
    },
  };
}
