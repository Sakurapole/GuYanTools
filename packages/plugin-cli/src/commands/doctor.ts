import { checkPooledWorkerSource } from '@guyantools/plugin-vite';
import type { PluginWidgetContribution } from '@guyantools/plugin-sdk';
import { permissions } from '../catalog.js';
import { validatePlugin } from './validate.js';
export const targetVersions = {
  hostVersionRange: '1.2.0',
  pluginApiVersion: '1.0.0',
  uiApiVersion: '1.0.0',
};

function satisfies(actual: string, range: string) {
  const match = /^(>=|<=|>|<|\^|~)?\s*(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
  if (!match) return false;
  const [major, minor, patch] = actual.split('.').map(Number);
  const [a, b, c] = match.slice(2).map(Number);
  const delta = major - a || minor - b || patch - c;
  switch (match[1]) {
    case '>=':
      return delta >= 0;
    case '<=':
      return delta <= 0;
    case '<':
      return delta < 0;
    case '>':
      return delta > 0;
    case '^':
      return major === a && delta >= 0;
    case '~':
      return major === a && minor === b && delta >= 0;
    default:
      return delta === 0;
  }
}
export function checkCompatibility(
  manifest: Record<string, unknown>,
  hostVersion = targetVersions.hostVersionRange
) {
  const errors: string[] = [],
    warnings: string[] = [];
  if (!/^\d+\.\d+\.\d+$/.test(hostVersion)) errors.push('Invalid --host-version');
  if (!['1.0', '1.1'].includes(String(manifest.schemaVersion)))
    errors.push('Unsupported schemaVersion');
  if (manifest.schemaVersion === '1.0')
    warnings.push('Legacy schemaVersion 1.0 remains supported. Use 1.1 for new projects.');
  if (!['ui', 'worker', 'hybrid'].includes(String(manifest.runtime)))
    errors.push('Unsupported runtime');
  if (manifest.ui && !manifest.uiApiVersion) errors.push('uiApiVersion is required for ui');
  for (const [key, version] of Object.entries({
    ...targetVersions,
    hostVersionRange: hostVersion,
  })) {
    const range = manifest[key];
    if (range !== undefined && (typeof range !== 'string' || !satisfies(version, range)))
      errors.push(key + ' incompatible with ' + version);
  }
  if (!Array.isArray(manifest.permissions)) errors.push('Missing permissions');
  else
    for (const p of manifest.permissions)
      if (!permissions.includes(p)) errors.push('Unsupported sandbox permission: ' + String(p));
  return { errors, warnings };
}
export async function doctor(root = process.cwd(), hostVersion?: string, sourceOnly = false) {
  const start = performance.now();
  const manifest = await validatePlugin(root, { checkEntryFiles: !sourceOnly });
  const result = checkCompatibility(manifest, hostVersion);
  if (sourceOnly && manifest.workerRuntime === 'pooled') {
    try {
      await checkPooledWorkerSource(root, manifest.permissions ?? []);
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  const schema = manifest.contributes ?? {};
  const widgets: PluginWidgetContribution[] = schema.widgets ?? [];
  const remote = widgets.filter((widget) => widget.render === 'remote');
  if (
    remote.length &&
    (manifest.hostVersionRange === undefined ||
      (typeof manifest.hostVersionRange === 'string' &&
        satisfies('1.0.0', manifest.hostVersionRange)))
  ) {
    result.warnings.push(
      'Remote UI v1: hostVersionRange allows host 1.0.0. Set a minimum tested host before release; the range does not negotiate remoteUI support.'
    );
  }
  if (widgets.some((widget) => widget.render === 'custom'))
    result.warnings.push('Custom widgets use separate browser views and may hide under overlays.');
  return {
    pluginId: manifest.id,
    ...result,
    sourceOnly,
    workerRuntime: manifest.workerRuntime,
    executionApiVersion: manifest.executionApiVersion,
    durationMs: Math.round(performance.now() - start),
    commands: schema.commands?.length ?? 0,
    widgets: widgets.length,
    remoteWidgets: remote.map(({ id, entry, remoteUiVersion }) => ({ id, entry, remoteUiVersion })),
    events: schema.events?.length ?? 0,
  };
}
