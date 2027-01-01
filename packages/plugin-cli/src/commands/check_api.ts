import fs from 'node:fs/promises';
import path from 'node:path';
import { permissions, events, locations } from '../catalog.js';
import { contributionSchemas } from './schema.js';
import { doctor, targetVersions } from './doctor.js';

const captures = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map((match) => match[1]);
export function compareCatalog(label: string, expected: string[], actual: string[]) {
  const differences: string[] = [];
  if (!expected.length || !actual.length) differences.push(label + ' empty source');
  for (const value of new Set([...expected, ...actual])) {
    if (!actual.includes(value)) differences.push(label + ' missing ' + value);
    if (!expected.includes(value)) differences.push(label + ' unknown ' + value);
  }
  return differences;
}
/** Repository checks inspect public literals only and never load the desktop process. */
export async function checkApi(root = process.cwd()) {
  const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
  const sdk = 'packages/plugin-sdk/src/',
    host = 'desktop/src/main/plugin-host/';
  const [
    matrix,
    contract,
    versions,
    eventSource,
    extensions,
    vite,
    runtime,
    client,
    commands,
    ipc,
    bindings,
    docs,
    tooling,
    index,
  ] = await Promise.all(
    [
      host + 'permission_matrix.ts',
      'desktop/src/contracts/plugin_host.ts',
      host + 'permission_manager.ts',
      sdk + 'events.ts',
      sdk + 'extensions.ts',
      'packages/plugin-vite/src/manifest.ts',
      sdk + 'runtime.ts',
      sdk + 'event_client.ts',
      sdk + 'command_transport.ts',
      host + 'ipc.ts',
      host + 'runtime_extensions.ts',
      'docs/desktop/plugin-development/API_REFERENCE.md',
      'docs/desktop/plugin-development/TOOLING.md',
      sdk + 'index.ts',
    ].map(read)
  );
  const allPermissions = captures(matrix, /permission:\s*['"]([\w.-]+)['"]/g);
  const sandbox = captures(
    matrix,
    /permission:\s*['"]([\w.-]+)['"],\s*tier:\s*['"](?:default|elevated)['"]/g
  );
  const eventCatalog = captures(
    eventSource,
    /^\s*['"]([\w.]+)['"]:\s*(?:null|['"][\w.]+['"]),?$/gm
  );
  const errors = [
    ...compareCatalog(
      'permission contract',
      allPermissions,
      captures(contract.match(/type PluginPermission\s*=([^;]+);/)?.[1] ?? '', /['"]([\w.-]+)['"]/g)
    ),
    ...compareCatalog('schema permissions', sandbox, permissions),
    ...compareCatalog('event names', eventCatalog, events),
    ...compareCatalog(
      'extension locations',
      captures(
        extensions.match(/PLUGIN_EXTENSION_LOCATIONS[^[]*\[([^\]]+)/)?.[1] ?? '',
        /['"]([\w.-]+)['"]/g
      ),
      locations
    ),
    ...compareCatalog(
      'contributions',
      captures(vite.match(/allowedContributions[^[]*\[([^\]]+)/)?.[1] ?? '', /['"](\w+)['"]/g),
      Object.keys(contributionSchemas)
    ),
  ];
  const expected = {
    HOST_VERSION: targetVersions.hostVersionRange,
    PLUGIN_API_VERSION: targetVersions.pluginApiVersion,
    PLUGIN_UI_API_VERSION: targetVersions.uiApiVersion,
  };
  for (const [key, value] of Object.entries(expected))
    if (!versions.includes(key + " = '" + value + "'")) errors.push('version drift ' + key);
  const requests = new Set(
    captures(
      [runtime, client, commands].join('\n'),
      /\b(?:call(?:<[^>]+>)?|invoke)\(\s*['"](plugin-runtime:[\w:-]+)['"]/g
    )
  );
  // forSession dispatches each operation through a shared channel prefix.
  const prefix = 'plugin-runtime:knowledge-editor:scoped:';
  if (requests.delete(prefix)) {
    const operations = captures(runtime, /\bscoped\(\s*['"]([\w-]+)['"]/g);
    if (!operations.length) errors.push('No scoped editor operations discovered');
    for (const operation of operations) requests.add(prefix + operation);
  }
  const registered = new Set(captures(ipc + bindings, /['"](plugin-runtime:[\w:-]+)['"]/g));
  if (!requests.size) errors.push('No SDK calls discovered');
  for (const request of requests)
    if (!registered.has(request)) errors.push('missing IPC ' + request);
  for (const grant of captures(
    ipc + bindings + eventSource,
    /(?:permission:\s*|requireGrant\(|settingsPermission\(|['"][\w.]+['"]:\s*)['"]([\w]+[.][\w.]+)['"]/g
  ))
    if (!allPermissions.includes(grant)) errors.push('unknown IPC/event permission ' + grant);
  const areas = new Set(captures(runtime, /^    (\w+):/gm));
  areas.add('events');
  for (const area of areas)
    if (!(docs + tooling).includes(area + (area === 'getContext' ? '(' : '.')))
      errors.push('undocumented SDK area ' + area);
  for (const name of ['schema', 'test', 'doctor', 'check-api'])
    if (!tooling.includes('guyantools-plugin ' + name)) errors.push('undocumented command ' + name);
  if (!index.includes('./testing.js')) errors.push('SDK entry missing testing export');
  const examples: string[] = [];
  for (const dir of await fs.readdir(path.join(root, 'examples'), { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const folder = path.join(root, 'examples', dir.name);
    if (!(await fs.readdir(folder)).includes('guyantools.plugin.json')) continue;
    examples.push(dir.name);
    try {
      const report = await doctor(folder, undefined, true);
      for (const issue of report.errors) errors.push(dir.name + ' ' + issue);
    } catch (error) {
      errors.push('invalid example ' + dir.name + ': ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  if (!examples.length) errors.push('No plugin examples found');
  return {
    errors: [...new Set(errors)],
    examples,
    channels: requests.size,
    permissions: sandbox.length,
    events: events.length,
  };
}
