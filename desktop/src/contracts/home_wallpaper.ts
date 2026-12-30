export type HomeWallpaperSelection =
  { mode: 'project'; projectId: string } | { mode: 'sync'; monitor: string };

export interface HomeWallpaperProject {
  id: string;
  title: string;
  kind: 'scene' | 'video' | 'web';
  origin: 'workshop' | 'local' | 'builtin';
  preview: boolean;
}

export interface HomeWallpaperCatalog {
  projects: HomeWallpaperProject[];
  monitors: { id: string; projectId: string }[];
}

export interface HomeWallpaperStream {
  sourceId: string;
  projectId: string;
}

export interface HomeWallpaperApi {
  list(): Promise<HomeWallpaperCatalog>;
  thumbnail(projectId: string): Promise<string | undefined>;
  start(lease: string, selection: HomeWallpaperSelection): Promise<HomeWallpaperStream>;
  stop(lease: string): Promise<void>;
  onRefresh(listener: (lease: string) => void): () => void;
}
