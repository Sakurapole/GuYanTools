import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerWix } from '@electron-forge/maker-wix';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { VitePlugin } from '@electron-forge/plugin-vite';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import fs from 'node:fs/promises';
import path from 'node:path';
import { checkDesktopResources, copyBuiltinPrograms } from './scripts/electron-builder-hooks.cjs';

async function copyNativeCorePackage({ buildPath }: { buildPath: string }) {
  const coreRoot = path.resolve(__dirname, '..', 'multi_platform_core');
  const packageRoot = path.join(buildPath, 'node_modules', '@guyantools', 'core');
  const files = [
    'index.js',
    'index.d.ts',
    'package.json',
    'multi-platform-core.win32-x64-msvc.node',
    'multi-platform-core.win32-arm64-msvc.node',
    'multi-platform-core.darwin-x64.node',
    'multi-platform-core.darwin-arm64.node',
    'multi-platform-core.linux-x64-gnu.node',
    'multi-platform-core.linux-arm64-gnu.node',
  ];

  await fs.rm(packageRoot, { recursive: true, force: true });
  await fs.mkdir(packageRoot, { recursive: true });

  for (const file of files) {
    const source = path.join(coreRoot, file);
    try {
      await fs.copyFile(source, path.join(packageRoot, file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && file.endsWith('.node')) {
        continue;
      }
      throw error;
    }
  }
}

// Packager preserves the source basename for extraResource, but this directory
// is named "resources" in the source tree and "android-tools" at runtime.
async function copyAndroidTools({ buildPath }: { buildPath: string }) {
  await fs.cp(
    path.resolve(__dirname, 'src', 'main', 'android-tools', 'resources'),
    path.join(path.dirname(buildPath), 'android-tools'),
    { recursive: true },
  );
}

const config: ForgeConfig = {
  outDir: process.env.FORGE_OUT_DIR || undefined,
  hooks: {
    postPackage: async (_config, { platform, outputPaths }) => {
      if (platform === 'win32') await Promise.all(outputPaths.map(checkDesktopResources));
    },
  },
  packagerConfig: {
    asar: true,
    extraResource: [
      path.resolve(__dirname, 'src', 'assets', 'icons'),
      path.resolve(__dirname, 'resources', 'model-plugins'),
      path.resolve(__dirname, 'resources', 'knowledge-plugins'),
      path.resolve(__dirname, 'resources', 'plugin-development-demo'),
      ...(process.platform === 'win32' ? [path.resolve(__dirname, 'resources', 'guyantools-terminal-broker.exe')] : []),
    ],
    afterCopy: [copyNativeCorePackage, copyAndroidTools, copyBuiltinPrograms],
  },
  rebuildConfig: {},
  makers: [
    new MakerWix(
      {
        language: 1033,
        manufacturer: 'Sakurapole',
        name: 'GuYanTools',
        exe: 'guyantools.exe',
        icon: path.resolve(__dirname, '..', 'mobile', 'windows', 'runner', 'resources', 'app_icon.ico'),
        shortcutFolderName: 'GuYanTools',
        shortcutName: 'GuYanTools',
        ui: {
          chooseDirectory: true,
        },
      },
      ['win32'],
    ),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({}),
    new MakerDeb({}),
  ],
  publishers: [
    {
      name: '@electron-forge/publisher-github',
      config: {
        repository: {
          owner: 'Sakurapole',
          name: 'GuYanTools',
        },
        draft: false,
        prerelease: false,
        tagPrefix: 'v',
        force: true,
        generateReleaseNotes: true,
      },
    },
  ],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new VitePlugin({
      // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
      // If you are familiar with Vite configuration, it will look really familiar.
      build: [
        {
          // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
          entry: 'src/main/index.ts',
          config: 'vite.main.config.mts',
          target: 'main',
        },
        {
          entry: 'src/main/sync/sync_worker_entry.ts',
          config: 'vite.sync-worker.config.mts',
          // Forge's Vite plugin only supports main/preload targets. The
          // worker config uses SSR mode and keeps its own output filename.
          target: 'main',
        },
        {
          entry: 'src/main/plugin-host/utility_worker_entry.ts',
          config: 'vite.plugin-worker.config.mts',
          target: 'main',
        },
        {
          entry: 'src/preload.ts',
          config: 'vite.preload.config.mts',
          target: 'preload',
        },
        {
          entry: 'src/core/plugin_core/preload.plugin.ts',
          config: 'vite.preload-plugin.config.mts',
          target: 'preload',
        },
        {
          entry: 'src/windows/screen-recording/preload.ts',
          config: 'vite.preload-recording.config.mts',
          target: 'preload',
        },
        {
          entry: 'src/windows/desktop-widget/preload.ts',
          config: 'vite.preload-desktop-widget.config.mts',
          target: 'preload',
        },
        {
          entry: 'src/preload_splash.ts',
          config: 'vite.preload-splash.config.mts',
          target: 'preload',
        }
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.mts',
        }
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
