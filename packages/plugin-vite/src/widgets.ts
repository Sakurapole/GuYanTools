import fs from 'node:fs';
import path from 'node:path';
import { normalizePath, type Plugin } from 'vite';
import type { PluginWidgetContribution } from '@guyantools/plugin-sdk';

/** Rollup input names are output paths without dist/ or the extension. */
export function widgetInputs(
  root: string,
  widgets: PluginWidgetContribution[] = [],
  sources: Record<string, string> = {}
) {
  const inputs = new Map<string, string>();
  const remote = widgets.filter((widget) => widget.render === 'remote');
  for (const id of Object.keys(sources)) {
    if (!remote.some((widget) => widget.id === id))
      throw new Error('PLUGIN_BUILD_ENTRY_INVALID: undeclared remote widget ' + id);
  }
  for (const widget of remote) {
    const entry = widget.entry.replace(/^\.\//, '');
    const label = 'widgets.' + widget.id + ' ' + entry;
    if (!entry.startsWith('dist/'))
      throw new Error('PLUGIN_BUILD_ENTRY_INVALID: ' + label + ' must be under dist/');
    const name = entry.slice('dist/'.length, -3);
    if (!name || ['index', 'worker', 'worker-bootstrap', '__proto__'].includes(name))
      throw new Error('PLUGIN_BUILD_ENTRY_INVALID: reserved output ' + label);
    const source = path.resolve(
      root,
      Object.hasOwn(sources, widget.id) ? sources[widget.id] : name + '.ts'
    );
    const relative = path.relative(root, source);
    if (
      !relative ||
      relative.startsWith('..' + path.sep) ||
      path.isAbsolute(relative) ||
      relative === '..' ||
      relative.startsWith('dist' + path.sep)
    )
      throw new Error('PLUGIN_BUILD_ENTRY_INVALID: ' + label + ' invalid source ' + source);
    let file = root;
    for (const part of relative.split(path.sep)) {
      file = path.join(file, part);
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat) throw new Error('PLUGIN_BUILD_ENTRY_MISSING: ' + label + ' ' + source);
      if (stat.isSymbolicLink() || (file === source && !stat.isFile()))
        throw new Error('PLUGIN_BUILD_ENTRY_INVALID: ' + label + ' ' + source);
    }
    if (inputs.has(name) && inputs.get(name) !== source)
      throw new Error('PLUGIN_BUILD_ENTRY_INVALID: conflicting sources for ' + label);
    inputs.set(name, source);
  }
  return inputs;
}

/** Keep module exports and verify the dependency graph without executing plugin code. */
export function verifyWidgetBundle(inputs: Map<string, string>, workerEntry: string): Plugin {
  return {
    name: 'guyantools:remote-widgets',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const visited = new Set<string>();
      const lazy = new Set<string>();
      const visit = (file: string) => {
        if (visited.has(file)) return;
        visited.add(file);
        const chunk = bundle[file];
        if (!chunk) this.error('PLUGIN_BUILD_ENTRY_MISSING: remote widget dependency ' + file);
        if (chunk.type === 'chunk') {
          for (const target of chunk.dynamicImports) lazy.add(target);
          for (const dependency of [
            ...chunk.imports,
            ...chunk.dynamicImports,
            ...chunk.referencedFiles,
          ])
            visit(dependency);
        }
      };
      // A declared module must also be reachable by a literal import in the worker graph.
      // HTML workers can provide their own named Rollup input and CSP.
      if (workerEntry === 'worker.js') visit(workerEntry);
      else {
        const html = workerEntry.replace(/^(?:\.\/)?dist\//, '/');
        for (const chunk of Object.values(bundle)) {
          if (
            chunk.type === 'chunk' &&
            chunk.isEntry &&
            chunk.facadeModuleId &&
            normalizePath(chunk.facadeModuleId).endsWith(html)
          )
            visit(chunk.fileName);
        }
      }
      for (const name of inputs.keys()) {
        const file = name + '.js';
        const chunk = bundle[file];
        if (chunk?.type !== 'chunk' || !chunk.isEntry || !chunk.exports.includes('default'))
          this.error('PLUGIN_BUILD_ENTRY_INVALID: ' + file + ' requires a default export');
        if (!lazy.has(file))
          this.error('PLUGIN_BUILD_ENTRY_INVALID: missing lazy worker import for ' + file);
        visit(file);
      }
    },
  };
}
