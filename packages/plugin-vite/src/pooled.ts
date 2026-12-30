import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import vue from '@vitejs/plugin-vue';
import react from '@vitejs/plugin-react';
import { normalizePath, parseAst, transformWithEsbuild, type Plugin, type UserConfig } from 'vite';
import {
  POOLED_BUNDLE_INDEX,
  POOLED_WORKER_ENTRY,
  isRemoteCustomElement,
  pooledWidgetMap,
  verifyPooledBundleIndex,
  type PluginWidgetContribution,
  type PluginDesktopWidgetContribution,
} from '@guyantools/plugin-sdk';
import type { GuYanPluginViteOptions } from './config';
import { widgetInputs } from './widgets';

/** Resolve Vite from the preset dependency, not a potentially absent global CLI. */
export function viteCliPath() {
  const pkg = createRequire(import.meta.url).resolve('vite/package.json');
  return path.join(path.dirname(pkg), 'bin/vite.js');
}

function invalid(reason: string): never {
  throw new Error('PLUGIN_BUILD_ENTRY_INVALID: ' + reason);
}

/** Inspect syntax, never import or evaluate the package during validation. */
function walk(root: unknown, visit: (node: Record<string, unknown>) => void) {
  const pending = [root];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      for (const child of value) pending.push(child);
    } else if ('type' in value) {
      visit(value);
      pending.push(...Object.values(value));
    }
  }
}

function hasActivate(ast: ReturnType<typeof parseAst>) {
  for (const node of ast.body) {
    if (node.type !== 'ExportNamedDeclaration') continue;
    const declaration = node.declaration;
    if (
      (declaration?.type === 'FunctionDeclaration' && declaration.id?.name === 'activate') ||
      (declaration?.type === 'VariableDeclaration' &&
        declaration.declarations.some(
          (item) => item.id.type === 'Identifier' && item.id.name === 'activate'
        )) ||
      node.specifiers.some(
        (item) => item.exported.type === 'Identifier' && item.exported.name === 'activate'
      )
    )
      return true;
  }
  return false;
}

export function validatePooledModule(code: string) {
  const ast = parseAst(code);
  if (!hasActivate(ast)) invalid('pooled worker requires a named activate export');
  walk(ast, (node) => {
    if (
      node.type === 'ImportExpression' ||
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportAllDeclaration' ||
      (node.type === 'ExportNamedDeclaration' && node.source) ||
      (node.type === 'MetaProperty' && (node.meta as { name: string }).name === 'import')
    )
      invalid('pooled worker must be self-contained: no unresolved imports or import.meta.url');
  });
}

function checkSource(ast: unknown, id: string, permissions: readonly string[]) {
  walk(ast, (node) => {
    if (node.type === 'MemberExpression') {
      const object = node.object as { name?: string; property?: { name?: string } };
      const property = node.property as { name?: string; value?: string };
      const name = property.name ?? property.value;
      if (object.name === 'window' || object.name === 'document' || name === 'pluginAPI')
        invalid(id + ': pooled workers cannot use window.pluginAPI or document');
      if (
        name === 'createPlayer' &&
        object.property?.name === 'media' &&
        !permissions.includes('media.playback')
      )
        throw new Error(
          'PLUGIN_PERMISSION_INVALID: ' + id + ' media.createPlayer requires media.playback'
        );
    }
    if (node.type === 'NewExpression' && (node.callee as { name?: string }).name === 'Audio')
      invalid(id + ': use api.media.createPlayer instead of new Audio');
    if (
      node.type === 'ImportDeclaration' &&
      String((node.source as { value: string }).value).startsWith('node:')
    )
      invalid(id + ': pooled workers cannot use Node');
  });
}

/** Source doctor checks the entry without running the plugin or loading vite.config. */
export async function checkPooledWorkerSource(root: string, permissions: string[]) {
  const file = path.resolve(root, 'src/worker.ts');
  const source = await fs.readFile(file, 'utf8');
  const { code } = await transformWithEsbuild(source, file, { loader: 'ts', tsconfigRaw: '{}' });
  const ast = parseAst(code);
  checkSource(ast, file, permissions);
  if (!hasActivate(ast)) invalid('pooled worker requires a named activate export');
}

async function digest(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function writeBundleIndex(
  outDir: string,
  widgets: PluginWidgetContribution[],
  desktopWidgets: PluginDesktopWidgetContribution[]
) {
  const assets: Record<string, string> = {};
  async function collect(relative: string) {
    for (const file of await fs.readdir(path.join(outDir, relative), { withFileTypes: true })) {
      const name = path.posix.join(relative, file.name);
      if (file.isSymbolicLink()) invalid('symbolic link in bundle: ' + name);
      if (file.isDirectory()) await collect(name);
      else if (/\.html?$/i.test(name)) invalid('HTML is not supported in pooled bundles: ' + name);
      else if (name.startsWith('assets/') && !name.endsWith('.map'))
        assets['dist/' + name] = await digest(path.join(outDir, name));
    }
  }
  await collect('');
  const index = {
    executionApiVersion: 1,
    workerSha256: await digest(path.join(outDir, 'worker.js')),
    widgets: pooledWidgetMap(widgets),
    ...(desktopWidgets.length ? { desktopWidgets: pooledWidgetMap(desktopWidgets) } : {}),
    assets,
  };
  await fs.writeFile(
    path.join(outDir, path.basename(POOLED_BUNDLE_INDEX)),
    JSON.stringify(index, null, 2) + '\n'
  );
}

export async function validatePooledPackage(
  root: string,
  widgets: PluginWidgetContribution[] | undefined,
  desktopWidgets?: PluginDesktopWidgetContribution[]
) {
  const checked = async (entry: string) => {
    let file = root;
    for (const part of entry.split('/')) {
      file = path.join(file, part);
      if ((await fs.lstat(file)).isSymbolicLink()) invalid('symbolic link in bundle: ' + entry);
    }
    return file;
  };
  validatePooledModule(await fs.readFile(await checked(POOLED_WORKER_ENTRY), 'utf8'));
  const files = await fs.readdir(path.join(root, 'dist'), { recursive: true });
  if (files.some((file) => /\.html?$/i.test(file)))
    invalid('HTML is not supported in pooled bundles');
  if (files.includes(path.basename(POOLED_BUNDLE_INDEX))) {
    const index = JSON.parse(await fs.readFile(await checked(POOLED_BUNDLE_INDEX), 'utf8'));
    await verifyPooledBundleIndex(
      index,
      widgets,
      async (entry) => digest(await checked(entry)),
      desktopWidgets
    );
  }
}

export function pooledWorkerConfig(
  root: string,
  options: GuYanPluginViteOptions,
  manifest: Record<string, any>
): UserConfig {
  const worker = path.resolve(options.workerEntry ?? path.join(root, 'src/worker.ts'));
  const widgets: PluginWidgetContribution[] = manifest.contributes?.widgets ?? [];
  const desktopWidgets: PluginDesktopWidgetContribution[] = manifest.contributes?.desktopWidgets ?? [];
  const inputs = widgetInputs(
    root,
    widgets.map((widget) =>
      widget.render === 'remote' && widget.entry === POOLED_WORKER_ENTRY
        ? { ...widget, entry: 'dist/widgets/' + widget.id + '.js' }
        : widget
    ),
    options.widgetEntries
  );
  const outDir = options.outDir ?? path.resolve(root, 'dist');
  const verify: Plugin = {
    name: 'guyantools:pooled-worker',
    apply: 'build',
    enforce: 'post',
    moduleParsed(info) {
      if (info.id.startsWith(normalizePath(root) + '/') && !info.id.includes('/node_modules/'))
        checkSource(info.ast, info.id, manifest.permissions ?? []);
    },
    generateBundle(_, bundle) {
      const chunk = bundle['worker.js'];
      if (chunk?.type !== 'chunk' || !chunk.exports.includes('activate'))
        invalid('pooled worker requires a named activate export');
      if (
        chunk.imports.length ||
        chunk.dynamicImports.length ||
        Object.values(bundle).some(
          (file) => (file.type === 'chunk' && file !== chunk) || /\.html?$/i.test(file.fileName)
        )
      )
        invalid('pooled worker must be one self-contained module without HTML');
      validatePooledModule(chunk.code);
      for (const [name, source] of inputs) {
        const id = normalizePath(source);
        const info = this.getModuleInfo(id);
        if (!info?.dynamicImporters.length || !chunk.moduleIds.includes(id))
          invalid('missing lazy worker import for ' + name);
        if (!info.exports?.includes('default')) invalid(name + ' requires a default export');
      }
    },
    async writeBundle() {
      await writeBundleIndex(outDir, widgets, desktopWidgets);
    },
  };
  return {
    root,
    base: '/',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    // Match the production React runtime even under a test/dev NODE_ENV.
    ...(options.framework === 'react' ? { esbuild: { jsxDev: false } } : {}),
    plugins: [
      options.framework === 'vue' ? vue({ template: { compilerOptions: { isCustomElement: isRemoteCustomElement } } }) : react(),
      verify,
    ],
    server: { host: '127.0.0.1' },
    experimental: { renderBuiltUrl: (filename) => 'asset:dist/' + filename },
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: options.dev === true,
      // Library mode avoids the HTML preload helper even for inline dynamic imports.
      lib: { entry: worker, formats: ['es'], fileName: () => 'worker.js' },
      rollupOptions: {
        input: { worker },
        preserveEntrySignatures: 'strict',
        output: {
          format: 'es',
          inlineDynamicImports: true,
          entryFileNames: 'worker.js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  };
}
