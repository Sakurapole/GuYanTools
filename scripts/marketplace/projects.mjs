// Only reviewed project roots enter a public build. Never scan userData, arbitrary
// installed folders, private ZIPs or test fixtures for things to upload.
export const projects = [
  'feed-aggregator',
  'download-manager',
  'browser-notes',
  'desktop-clock',
  'desktop-focus',
  'desktop-monitor',
  'desktop-notes',
  'desktop-resources',
  'hello-plugin',
  'remote-dashboard',
  'music-source-netease',
  'music-source-qq',
  'autohotkey',
  'bluetooth-audio-receiver',
  'link-downloader',
  'screen-off',
  'pixi-splash',
  'linea-splash',
].map((name) => ({ name, directory: 'examples/' + name, native: false }));

for (const name of [
  'desktop-lyrics',
  'image-viewer',
  'lyric-island',
  'text-editor',
  'wallpaper-engine',
])
  projects.push({
    name,
    directory: 'native_apps/apps/' + name,
    native: true,
    // A published version has exactly one ZIP. Keep 0.1.0 available to x64 clients.
    ...(name === 'lyric-island' && { windowsArch: 'arm64' }),
  });

export const builtinIds = new Set([
  'guyantools.image-enhancement',
  'guyantools.knowledge-excalidraw',
  'guyantools.knowledge-drawio',
  'guyantools.knowledge-text',
  'guyantools.desktop-widgets',
  'guyantools.screenshot-native',
]);

export const catalogRepository = 'Sakurapole/guyantools-plugin-marketplace';
export const repository = 'https://github.com/' + catalogRepository;
export const marketplaceId = 'sakurapole';
export const manifestName = 'guyantools.plugin.json';

export function selectProjects(names = []) {
  for (const name of names)
    if (!projects.some((project) => project.name === name))
      throw new Error('Unknown marketplace project: ' + name);
  return projects.filter((project) => !names.length || names.includes(project.name));
}
