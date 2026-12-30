const path = require('node:path');
const { afterPack } = require('./scripts/electron-builder-hooks.cjs');
const { bundles } = require('../scripts/desktop-build.cjs');
const { builtinApps } = require('../scripts/stage-builtin-native.cjs');

module.exports = {
  appId: 'com.sakurapole.guyantools',
  productName: 'GuYanTools',
  directories: {
    output: 'out',
  },
  files: [
    ...bundles.map((target) => ({
      from: path.resolve(__dirname, '.vite/package', target),
      to: target === 'renderer' ? '.vite/renderer/main_window' : '.vite/build',
    })),
    'package.json',
    'node_modules/**/*',
    '!node_modules/@guyantools/core/**/*',
    '!node_modules/.cache/**/*',
    '!node_modules/**/{test,tests,__tests__}/**/*',
    {
      from: path.resolve(__dirname, '../multi_platform_core'),
      to: 'node_modules/@guyantools/core',
      filter: ['index.js', 'index.d.ts', 'package.json', 'multi-platform-core.*.node'],
    },
  ],
  extraResources: [
    {
      from: path.resolve(__dirname, 'src/windows/main/music/visualizers/folia'),
      to: 'licenses/folia',
      filter: [
        'THIRD_PARTY_NOTICE.md',
        'LICENSE.AGPL-3.0.txt',
        'components/visualizer/nebbia/nebbiaRaindrop.LICENSE.txt',
        'components/visualizer/cappella/avatar/README.md',
        'components/visualizer/cappella/emo/README.md',
      ],
    },
    {
      from: path.resolve(__dirname, 'src/windows/main/widgets/home/motion/THIRD_PARTY_NOTICE.md'),
      to: 'licenses/motion/THIRD_PARTY_NOTICE.md',
    },
    {
      from: path.resolve(__dirname, '../node_modules/mediabunny/LICENSE'),
      to: 'licenses/motion/Mediabunny.LICENSE.txt',
    },
    {
      from: path.resolve(__dirname, 'src', 'assets', 'icons'),
      to: 'icons',
    },
    {
      from: path.resolve(__dirname, 'src', 'main', 'android-tools', 'resources'),
      to: 'android-tools',
    },
    {
      from: path.resolve(__dirname, 'resources', 'model-plugins'),
      to: 'model-plugins',
    },
    {
      from: path.resolve(__dirname, 'resources', 'knowledge-plugins'),
      to: 'knowledge-plugins',
    },
    {
      from: path.resolve(__dirname, 'resources', 'plugin-development-demo'),
      to: 'plugin-development-demo',
    },
  ],
  asar: true,
  asarUnpack: ['**/*.node'],
  async beforePack() {},
  afterPack,
  publish: [
    {
      provider: 'github',
      owner: 'Sakurapole',
      repo: 'GuYanTools',
      releaseType: 'release',
    },
  ],
  win: {
    extraResources: [
      ...Object.entries(builtinApps).map(([name, { files, entry }]) => ({
        from: path.resolve(__dirname, 'resources', name),
        to: name,
        filter: [...files, entry],
      })),
      {
        from: path.resolve(__dirname, 'resources/guyantools-terminal-broker.exe'),
        to: 'guyantools-terminal-broker.exe',
      },
    ],
    target: [
      {
        target: 'nsis',
        arch: ['x64'],
      },
    ],
    artifactName: 'GuYanTools-${version}-setup-${arch}.${ext}',
    icon: path.resolve(__dirname, '..', 'mobile', 'windows', 'runner', 'resources', 'app_icon.ico'),
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: 'always',
    createStartMenuShortcut: true,
    shortcutName: 'GuYanTools',
  },
};
