import { defineAsyncComponent } from 'vue';
import type { CategoryItem, GridConfig, GridItem } from '../../types/grid';
import InfiniteWall from './InfiniteWall.vue';

export interface HomeCanvasProps {
  category: CategoryItem;
  config: GridConfig;
  widgetsActive: boolean;
}

export type HomeCanvasEvents = {
  layoutChange: [items: GridItem[]];
  open: [item: GridItem];
  delete: [item: GridItem];
  edit: [item: GridItem];
  create: [];
};

export interface HomeCanvasApi {
  positionFor(item: GridItem, pointer?: { x: number; y: number }): { col: number; row: number };
  // The legacy grid caches reflows. Reactive layouts need no invalidation.
  invalidate?(): void;
}

export const homeLayouts = {
  wall: { canvas: InfiniteWall, navigation: 'ring', gap: 4 },
  grid: {
    canvas: defineAsyncComponent(() => import('./CompArea.vue')),
    navigation: 'sidebar',
    gap: 8,
  },
} as const;

export type HomeLayout = (typeof homeLayouts)[keyof typeof homeLayouts];

export function resolveHomeLayout(name: keyof typeof homeLayouts = 'wall'): HomeLayout {
  return homeLayouts[name];
}
