import fs from 'node:fs';
import path from 'node:path';
import type { PluginWidgetContribution } from '@guyantools/plugin-sdk';

/** Map logical module keys to source files for pooled graph validation. */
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
