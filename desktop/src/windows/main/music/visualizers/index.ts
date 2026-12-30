import { MusicVisualizerRegistry } from './registry';
import { lyricsVisualizer } from './lyrics';
import { lumiereVisualizer } from './lumiere';
import { nebbiaVisualizer } from './nebbia';
import { metaphorVisualizer } from './metaphor';
import { pendoloVisualizer } from './pendolo';
import { cappellaVisualizer } from './cappella';

export {
  MusicVisualizerRegistry,
  lyricsVisualizer,
  lumiereVisualizer,
  nebbiaVisualizer,
  metaphorVisualizer,
  pendoloVisualizer,
  cappellaVisualizer,
};
export { createFrameLoop } from './frame_loop';
export type {
  MusicVisualizerContext,
  MusicVisualizerDefinition,
  MusicVisualizerSetting,
} from '@/contracts/music_visualizer';

export const DEFAULT_MUSIC_VISUALIZER_ID = 'lyrics';

export const musicVisualizers = new MusicVisualizerRegistry();
musicVisualizers.register(lyricsVisualizer);
musicVisualizers.register(lumiereVisualizer);
musicVisualizers.register(nebbiaVisualizer);
musicVisualizers.register(metaphorVisualizer);
musicVisualizers.register(pendoloVisualizer);
musicVisualizers.register(cappellaVisualizer);
