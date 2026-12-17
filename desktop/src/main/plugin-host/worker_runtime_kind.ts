import path from 'node:path';
import { validateWorkerProtocol } from '@guyantools/plugin-sdk';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { PluginApiError } from './plugin_api_error';

export function resolveWorkerRuntimeKind(record: InstalledPluginRecord): 'browser' | 'pooled' {
  const { manifest, resolvedEntryPaths } = record;
  try {
    validateWorkerProtocol(manifest);
  } catch (error) {
    throw new PluginApiError(
      'INVALID_INPUT',
      error instanceof Error ? error.message : String(error)
    );
  }
  const worker = resolvedEntryPaths.worker ?? '';
  if (manifest.workerRuntime === 'pooled') {
    if (!path.normalize(worker).endsWith(path.sep + path.normalize(manifest.entry.worker!)))
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_ENTRY_INVALID: expected dist/worker.js');
    return 'pooled';
  }
  if (!/\.html?$/i.test(worker) || !/\.html?$/i.test(manifest.entry.worker ?? ''))
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_ENTRY_INVALID: worker must be HTML');
  return 'browser';
}
