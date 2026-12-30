import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type {
  HomeWallpaperCatalog,
  HomeWallpaperSelection,
  HomeWallpaperStream,
} from '@/contracts/home_wallpaper';
import {
  discoverProjects,
  previewBytes,
  readMonitors,
  resolveProject,
  validateProject,
  type WallpaperProject,
} from './library';
import { createWallpaperWindow, runningPlayer, type WallpaperWindow } from './player';

interface Playback {
  lease: string;
  window?: WallpaperWindow;
  unsubscribe?: () => void;
}

function watchSelection(root: string, changed: () => void) {
  const observers: FSWatcher[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observe = (dir: string, name: string) => {
    try {
      const observer = watch(dir, { persistent: false }, (_, file) => {
        if (file && file.toLowerCase() !== name) return;
        clearTimeout(timer);
        timer = setTimeout(changed, 450);
      });
      observer.on('error', () => observer.close());
      observers.push(observer);
    } catch {
      /* Older players can lack a playlist state folder. */
    }
  };
  observe(root, 'config.json');
  observe(path.join(root, 'bin'), 'playliststate.bin');
  return () => {
    clearTimeout(timer);
    for (const observer of observers) observer.close();
  };
}

function validSource(value: HomeWallpaperSelection) {
  if (value?.mode === 'project')
    return typeof value.projectId === 'string' && /^[a-f0-9]{64}$/.test(value.projectId);
  return (
    value?.mode === 'sync' &&
    typeof value.monitor === 'string' &&
    /^Monitor\d{1,3}$/.test(value.monitor)
  );
}

export class HomeWallpaperService {
  private active?: Playback;
  private projects = new Map<string, WallpaperProject>();
  private libraryRoot = '';
  private stopping = Promise.resolve();

  constructor(private readonly refresh: (lease: string) => void) {}

  private async catalog(root: string, reload = false): Promise<HomeWallpaperCatalog> {
    if (this.libraryRoot !== root || reload) {
      this.projects = await discoverProjects(root);
      this.libraryRoot = root;
    }
    const projects = Array.from(this.projects.values(), (p) => p.info);
    return { projects, monitors: await readMonitors(root, this.projects) };
  }

  async list() {
    const player = await runningPlayer();
    return this.catalog(player.root, true);
  }

  async thumbnail(id: string) {
    return previewBytes(this.projects.get(id)).catch((): undefined => undefined);
  }

  async start(lease: string, source: HomeWallpaperSelection): Promise<HomeWallpaperStream> {
    if (typeof lease !== 'string' || !/^[a-f0-9-]{36}$/.test(lease) || !validSource(source)) {
      throw new Error('无效的壁纸选择');
    }
    const stopping = this.stop();
    const session: Playback = { lease };
    this.active = session;
    const assertCurrent = () => {
      if (session !== this.active) throw new Error('背景已切换');
    };
    try {
      const [player] = await Promise.all([runningPlayer(), stopping]);
      assertCurrent();
      const library = await this.catalog(player.root);
      const project = resolveProject(source, library);
      const saved = project && this.projects.get(project.id);
      if (!saved) throw new Error('未找到所选壁纸，请检查订阅或重新选择显示器。');
      const verified = await validateProject(saved);
      assertCurrent();
      if (source.mode === 'sync') {
        const changed = async () => {
          let monitors = await readMonitors(player.root, this.projects);
          if (this.active !== session) return;
          if (!monitors.some((m) => m.id === source.monitor)) {
            // Workshop content might have arrived after the initial scan.
            monitors = (await this.catalog(player.root, true)).monitors;
          }
          if (this.active !== session) return;
          if (monitors.find((m) => m.id === source.monitor)?.projectId !== saved.info.id)
            this.refresh(lease);
        };
        session.unsubscribe = watchSelection(player.root, () => {
          void changed().catch(() => {});
        });
      }
      session.window = createWallpaperWindow(player, verified.manifest);
      const sourceId = await session.window.source;
      assertCurrent();
      return { sourceId, projectId: saved.info.id };
    } catch (error) {
      if (this.active === session) await this.stop();
      throw error;
    }
  }

  stop(lease?: string) {
    const current = this.active;
    if (!current || (lease !== undefined && current.lease !== lease)) return this.stopping;
    this.active = undefined;
    current.unsubscribe?.();
    if (current.window) this.stopping = current.window.close();
    return this.stopping;
  }

  dispose() {
    this.projects.clear();
    this.libraryRoot = '';
    return this.stop();
  }
}
