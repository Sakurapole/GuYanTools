import { writeManifestSchema } from './schema.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function createPlugin(
  name: string,
  framework: 'vue' | 'react',
  cwd = process.cwd(),
  options: { remoteWidget?: boolean } = {}
) {
  if (options.remoteWidget && framework !== 'vue')
    throw new Error('PLUGIN_CREATE_INVALID_FRAMEWORK: --remote-widget requires Vue');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error('PLUGIN_CREATE_INVALID_NAME');
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const bundledTemplates = path.resolve(moduleDirectory, '..', 'templates');
  const sourceRoot = (await exists(bundledTemplates))
    ? bundledTemplates
    : path.resolve(moduleDirectory, '..', '..', 'src', 'templates');
  const targetRoot = path.join(cwd, name);
  await fs.cp(path.join(sourceRoot, 'shared'), targetRoot, {
    recursive: true,
    filter: (file) => !options.remoteWidget || path.basename(file) !== 'env.d.ts',
  });
  if (options.remoteWidget) {
    await fs.copyFile(
      path.join(sourceRoot, framework, 'package.json'),
      path.join(targetRoot, 'package.json')
    );
  } else {
    await fs.cp(path.join(sourceRoot, framework), targetRoot, { recursive: true, force: true });
  }
  await fs.mkdir(path.join(targetRoot, 'tests'), { recursive: true });
  await fs.copyFile(
    path.join(sourceRoot, 'plugin.test.mjs.tpl'),
    path.join(targetRoot, 'tests', 'plugin.test.mjs'),
    fs.constants.COPYFILE_EXCL
  );
  const manifestPath = path.join(targetRoot, 'guyantools.plugin.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as Record<string, any>;
  manifest.id = name.replace(/[^a-z0-9-]/g, '-');
  await writeManifestSchema(targetRoot);
  manifest.$schema = './guyantools.plugin.schema.json';
  manifest.name = name;
  manifest.displayName = name;
  if (options.remoteWidget) {
    await fs.cp(path.join(sourceRoot, 'remote-widget'), targetRoot, {
      recursive: true,
      filter: (file) => !file.endsWith('.html'),
    });
    manifest.hostVersionRange = '>=1.2.0';
    manifest.workerRuntime = 'pooled';
    manifest.executionApiVersion = 1;
    manifest.runtime = 'worker';
    manifest.entry = { worker: 'dist/worker.js' };
    manifest.permissions = ['ui.contribute'];
    delete manifest.contributes.pages;
    manifest.contributes.widgets = [
      {
        id: 'counter',
        title: name,
        target: 'home',
        render: 'remote',
        remoteUiVersion: 1,
        entry: 'dist/widgets/counter.js',
      },
    ];
  }
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const packagePath = path.join(targetRoot, 'package.json');
  const pkg = JSON.parse(await fs.readFile(packagePath, 'utf8'));
  pkg.name = name;
  pkg.scripts.test = 'guyantools-plugin test';
  pkg.scripts.doctor = 'guyantools-plugin doctor';
  // Only the repository's examples/* directory is included in its plugin workspace.
  const parent = path.resolve(cwd);
  const root = path.dirname(parent);
  if (
    path.basename(parent) === 'examples' &&
    (await exists(path.join(root, 'pnpm-workspace.yaml'))) &&
    (await exists(path.join(root, 'packages/plugin-cli/package.json'))) &&
    (await exists(path.join(root, 'packages/plugin-sdk/package.json')))
  ) {
    pkg.devDependencies['@guyantools/plugin-cli'] = 'workspace:*';
    pkg.devDependencies['@guyantools/plugin-sdk'] = 'workspace:*';
  }
  await fs.writeFile(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
  return targetRoot;
}

async function exists(directory: string) {
  try {
    await fs.access(directory);
    return true;
  } catch {
    return false;
  }
}
