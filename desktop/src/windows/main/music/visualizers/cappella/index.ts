import { createFoliaVisualizerDefinition } from '../folia_bridge/mountFoliaVisualizer';

export const cappellaVisualizer = createFoliaVisualizerDefinition({
  id: 'cappella',
  label: '群唱',
  order: 50,
  interactive: true,
});
