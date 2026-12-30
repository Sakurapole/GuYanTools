import { createHash } from 'node:crypto';
import { promises as fs, type Dirent } from 'node:fs';
import path from 'node:path';
import type {
  HomeWallpaperCatalog,
  HomeWallpaperProject,
  HomeWallpaperSelection,
} from '@/contracts/home_wallpaper';

export interface WallpaperProject {
  info: HomeWallpaperProject;
  manifest: string;
  preview?: string;
}

const normalize = (value: string) => path.resolve(value).replaceAll('\\', '/').toLowerCase();
const projectId = (dir: string) => createHash('sha256').update(normalize(dir)).digest('hex');

async function readLimited(file: string, limit: number) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > limit) throw new Error('壁纸文件不可用');
  return fs.readFile(file);
}

async function readProject(
  dir: string,
  origin: HomeWallpaperProject['origin']
): Promise<WallpaperProject | undefined> {
  const manifest = path.join(dir, 'project.json');
  const data: { type?: unknown; title?: unknown; file?: unknown; preview?: unknown } = JSON.parse(
    (await readLimited(manifest, 4 * 1024 * 1024)).toString('utf8').replace(/^\uFEFF/, '')
  );
  const kind = String(data?.type).toLowerCase();
  if (kind !== 'scene' && kind !== 'video' && kind !== 'web') return;
  if (
    typeof data.file !== 'string' ||
    !data.file ||
    data.file.includes(':') ||
    data.file.includes('\0')
  )
    return;
  if (path.isAbsolute(data.file) || data.file.split(/[\\/]/).includes('..')) return;
  const entry = path.resolve(dir, data.file);
  if (!normalize(entry).startsWith(normalize(dir) + '/')) return;
  const extensions = {
    scene: ['.json', '.pkg'],
    web: ['.html', '.htm'],
    video: ['.mp4', '.webm', '.mkv', '.mov', '.avi', '.wmv', '.m4v'],
  };
  if (!extensions[kind].includes(path.extname(entry).toLowerCase())) return;
  // Packed scenes reference a virtual scene.json inside scene.pkg.
  const file = await fs.lstat(entry).catch((): undefined => undefined);
  if (file) {
    if (!file.isFile() || normalize(await fs.realpath(entry)) !== normalize(entry)) return;
  } else if (kind === 'video' || !(await fs.lstat(path.join(dir, 'scene.pkg'))).isFile()) return;

  const title =
    typeof data.title === 'string' && data.title.trim()
      ? data.title.trim().slice(0, 180)
      : path.basename(dir);
  const preview =
    typeof data.preview === 'string' && /^[^/\\:]+\.(?:png|gif|jpe?g|webp)$/i.test(data.preview)
      ? path.join(dir, data.preview)
      : undefined;
  return {
    manifest,
    preview,
    info: { id: projectId(dir), title, kind, origin, preview: !!preview },
  };
}

async function projectRoots(root: string) {
  const library = path.resolve(root, '../..');
  const steamApps = new Set([library]);
  // A workshop library can be on a different Steam drive.
  try {
    const paths = (
      await readLimited(path.join(library, 'libraryfolders.vdf'), 1024 * 1024)
    ).toString('utf8');
    for (const [, value] of paths.matchAll(/"path"\s+"([^"]+)"/g)) {
      if (/^[a-z]:[\\/]/i.test(value))
        steamApps.add(path.join(value.replaceAll('\\\\', '\\'), 'steamapps'));
    }
  } catch {
    /* Secondary libraries need not have a libraryfolders.vdf. */
  }
  return [
    ...Array.from(steamApps, (dir) => ({
      folder: path.join(dir, 'workshop', 'content', '431960'),
      origin: 'workshop' as const,
    })),
    { folder: path.join(root, 'projects', 'myprojects'), origin: 'local' as const },
    { folder: path.join(root, 'projects', 'defaultprojects'), origin: 'builtin' as const },
  ];
}

export async function discoverProjects(root: string) {
  const projects = new Map<string, WallpaperProject>();
  for (const { folder, origin } of await projectRoots(root)) {
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch((): Dirent[] => []);
    const directories = entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink());
    for (let start = 0; start < directories.length; start += 16) {
      const batch = await Promise.all(
        directories
          .slice(start, start + 16)
          .map((entry) =>
            readProject(path.join(folder, entry.name), origin).catch((): undefined => undefined)
          )
      );
      for (const project of batch) if (project) projects.set(project.info.id, project);
    }
  }
  return projects;
}

export async function validateProject(project: WallpaperProject) {
  const dir = path.dirname(project.manifest);
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error('壁纸目录已变更');
  const current = await readProject(dir, project.info.origin);
  if (!current || current.info.kind !== project.info.kind || current.info.id !== project.info.id)
    throw new Error('壁纸项目已变更，请重新选择');
  return current;
}

export async function previewBytes(project?: WallpaperProject) {
  if (!project?.preview) return;
  const file = project.preview;
  if (normalize(await fs.realpath(file)) !== normalize(file)) return;
  return readLimited(file, 8 * 1024 * 1024);
}

interface ConfiguredSource {
  id: string;
  playlist: Set<string>;
}

export function configuredWallpapers(config: unknown) {
  const result = new Map<string, ConfiguredSource>();
  if (!config || typeof config !== 'object') return result;
  for (const value of Object.values(config)) {
    const selected: unknown = value?.general?.wallpaperconfig?.selectedwallpapers;
    if (!selected || typeof selected !== 'object') continue;
    for (const [name, source] of Object.entries(selected)) {
      if (
        /^Monitor\d+$/.test(name) &&
        source &&
        typeof source === 'object' &&
        'file' in source &&
        typeof source.file === 'string'
      ) {
        const entries: unknown =
          'playlist' in source &&
          source.playlist &&
          typeof source.playlist === 'object' &&
          'items' in source.playlist
            ? source.playlist.items
            : undefined;
        const playlist = new Set<string>();
        if (Array.isArray(entries)) {
          for (const item of entries)
            if (typeof item === 'string') playlist.add(projectId(path.dirname(item)));
        }
        result.set(name, { id: projectId(path.dirname(source.file)), playlist });
      }
    }
  }
  return result;
}

// Wallpaper Engine keeps the currently playing entry of each playlist here.
// Read only the known length-prefixed monitor and file fields. Unknown versions
// fall back to config.json. File paths never serve as permission to open files.
export function playingWallpapers(data: Buffer) {
  const result = new Map<string, string>();
  if (
    data.length < 20 ||
    data.readUInt32LE(0) !== 8 ||
    data.toString('ascii', 4, 12) !== 'PLPV0005'
  )
    return result;
  const header = data.indexOf('wallpaperconfig');
  if (header < 4 || data.readUInt32LE(header - 4) !== 15) return result;
  const sectionEnd = data.indexOf('wallpaperconfig', header + 15);
  const end = sectionEnd < 0 ? data.length : sectionEnd;
  for (
    let i = data.indexOf('Monitor', header + 15);
    i > 3 && i < end;
    i = data.indexOf('Monitor', i + 7)
  ) {
    const count = data.readUInt32LE(i - 4);
    if (count < 8 || count > 10 || i + count + 8 > end) continue;
    const monitor = data.toString('ascii', i, i + count);
    if (!/^Monitor\d+$/.test(monitor) || result.has(monitor)) continue;
    const length = data.readUInt32LE(i + count + 4);
    const start = i + count + 8;
    if (length < 1 || length > 32768 || start + length > end) continue;
    const file = data.toString('utf8', start, start + length);
    if (!file.includes('\0')) result.set(monitor, projectId(path.dirname(file)));
  }
  return result;
}

export async function readMonitors(root: string, projects: Map<string, WallpaperProject>) {
  const configFile = path.join(root, 'config.json');
  const stateFile = path.join(root, 'bin', 'playliststate.bin');
  const configured = await readLimited(configFile, 48 * 1024 * 1024)
    .then((b) => configuredWallpapers(JSON.parse(b.toString('utf8').replace(/^\uFEFF/, ''))))
    .catch(() => new Map<string, ConfiguredSource>());
  const playing = await readLimited(stateFile, 8 * 1024 * 1024)
    .then(playingWallpapers)
    .catch(() => new Map<string, string>());
  const monitors: HomeWallpaperCatalog['monitors'] = [];
  for (const [id, entry] of configured) {
    const current = playing.get(id);
    // The binary state can outlive a removed playlist. A later manual choice wins.
    const projectId = current && entry.playlist.has(current) ? current : entry.id;
    if (projects.has(projectId)) monitors.push({ id, projectId });
  }
  return monitors.sort((a, b) => Number(a.id.slice(7)) - Number(b.id.slice(7)));
}

export function resolveProject(selection: HomeWallpaperSelection, catalog: HomeWallpaperCatalog) {
  const id =
    selection.mode === 'sync'
      ? catalog.monitors.find((m) => m.id === selection.monitor)?.projectId
      : selection.projectId;
  return catalog.projects.find((p) => p.id === id);
}
