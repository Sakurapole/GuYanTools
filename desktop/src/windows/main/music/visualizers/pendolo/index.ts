import { createFoliaVisualizerDefinition } from '../folia_bridge/mountFoliaVisualizer';

export const pendoloVisualizer = createFoliaVisualizerDefinition({
  id: 'pendolo',
  label: '时计',
  order: 40,
  interactive: true,
});
