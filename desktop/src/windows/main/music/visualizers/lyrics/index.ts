import { createApp, type App } from 'vue';
import type {
  MusicVisualizerContext,
  MusicVisualizerDefinition,
} from '@/contracts/music_visualizer';
import { LYRICS_VISUALIZER_SETTINGS } from './geometry';
import LyricsVisualizerView from './LyricsVisualizerView.vue';

/** Standard split-screen lyrics visualizer with configurable arc or straight layout. */
export const lyricsVisualizer: MusicVisualizerDefinition = {
  id: 'lyrics',
  label: '标准歌词',
  order: 0,
  interactive: true,
  settings: LYRICS_VISUALIZER_SETTINGS,
  mount(container: HTMLElement, context: MusicVisualizerContext): () => void {
    const mountEl = document.createElement('div');
    mountEl.style.width = '100%';
    mountEl.style.height = '100%';
    mountEl.style.position = 'relative';
    mountEl.style.overflow = 'hidden';
    container.appendChild(mountEl);

    const app: App<Element> = createApp(LyricsVisualizerView, { context });
    app.mount(mountEl);

    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      app.unmount();
      mountEl.remove();
    };
  },
};
