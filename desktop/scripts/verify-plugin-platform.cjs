const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const desktop = path.resolve(__dirname, '..');
const repo = path.resolve(desktop, '..');

const required = [
  'src/contracts/plugin_media.ts',
  'src/main/plugin-host/marketplace_resolver.ts',
  'src/main/plugin-host/plugin_paths.ts',
  'src/main/plugin-host/context_guard.ts',
  'src/main/plugin-host/services/network_service.ts',
  'src/main/plugin-host/services/file_grant_service.ts',
  'src/main/plugin-host/services/downloads_service.ts',
  'src/main/plugin-host/services/job_service.ts',
  'src/main/plugin-host/services/media_service.ts',
  'src/main/plugin-host/services/secret_service.ts',
];
for (const relative of required) {
  if (!fs.existsSync(path.join(desktop, relative)))
    throw new Error(`Missing plugin platform file: ${relative}`);
}

const hostFiles = [
  'src/main/plugin-host/manifest_resolver.ts',
  'src/main/plugin-host/marketplace_resolver.ts',
  'src/main/plugin-host/services/network_service.ts',
  'src/main/plugin-host/services/media_service.ts',
];
for (const relative of hostFiles) {
  const content = fs.readFileSync(path.join(desktop, relative), 'utf8');
  if (/bilibili|SESSDATA|\bBV[0-9A-Z]{4,}\b/i.test(content))
    throw new Error(`Site-specific coupling found in ${relative}`);
}

const runtime = fs.readFileSync(path.join(desktop, 'src/main/plugin-host/runtime_security.ts'), 'utf8');
for (const token of ['sandbox: true', 'nodeIntegration: false', 'webSecurity: true', 'webviewTag: false']) {
  if (!runtime.includes(token)) throw new Error(`Runtime security invariant missing: ${token}`);
}

const resolver = fs.readFileSync(path.join(desktop, 'src/main/plugin-host/manifest_resolver.ts'), 'utf8');
for (const token of [
  'All sandboxed JavaScript plugins now use one execution contract',
  "Object.keys(manifest.entry).some((key) => key !== 'worker')",
  'manifest.contributes?.knowledgeEditors?.length',
  'pooled entry.worker must export activate, not HTML',
  'validateRemoteWidgetRuntime(manifest)',
]) {
  if (!resolver.includes(token)) throw new Error(`Host manifest invariant missing: ${token}`);
}

const pluginPage = fs.readFileSync(path.join(desktop, 'src/windows/main/pages/Plugins/Plugins.vue'), 'utf8');
for (const token of [
  'installSource',
  'manifest.version',
  'resolvedCommit',
  'manifest.permissions',
  'approvedPermissions',
  'manifest.capabilities',
  'plugin.status',
  'errorMessage',
]) {
  if (!pluginPage.includes(token)) throw new Error(`Plugin management UI field missing: ${token}`);
}

const legacyKeys = new Set(['iframe', 'iframeUrl', 'iframeEntry', 'htmlEntry', 'htmlUrl', 'htmlPath']);
function collectLegacyKeys(value, prefix = '') {
  const found = [];
  if (!value || typeof value !== 'object') return found;
  for (const [key, child] of Object.entries(value)) {
    const current = prefix ? `${prefix}.${key}` : key;
    if (legacyKeys.has(key)) found.push(current);
    found.push(...collectLegacyKeys(child, current));
  }
  return found;
}

function childPluginRoots(parent) {
  if (!fs.existsSync(parent)) return [];
  return fs.readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parent, entry.name))
    .filter((directory) => fs.existsSync(path.join(directory, 'guyantools.plugin.json')));
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function inspectPlugin(directory, approvals) {
  const manifestPath = path.join(directory, 'guyantools.plugin.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return { id: path.basename(directory), path: directory, kind: 'pending-upgrade', reasons: ['invalid-manifest'] };
  }
  const reasons = [];
  const native = manifest.runtime === 'native-ui';
  if (native) {
    if (manifest.trustLevel !== 'trusted' || !manifest.nativeUi || !Array.isArray(manifest.permissions) ||
        !manifest.permissions.includes('ui.native-window') || !manifest.nativeUi.entry) reasons.push('native-manifest-incomplete');
    return { id: manifest.id, path: directory, kind: reasons.length ? 'pending-upgrade' : 'native-trusted', reasons };
  }
  if (manifest.workerRuntime !== 'pooled') reasons.push('not-pooled');
  if (!['worker', 'hybrid'].includes(manifest.runtime)) reasons.push('runtime-not-pooled-worker');
  if (!manifest.entry || Object.keys(manifest.entry).length !== 1 || manifest.entry.worker !== 'dist/worker.js')
    reasons.push('legacy-entry');
  if (manifest.contributes && Object.hasOwn(manifest.contributes, 'knowledgeEditors'))
    reasons.push('knowledgeEditors');
  if ((manifest.contributes?.pages ?? []).some((page) => page && page.entry !== undefined))
    reasons.push('html-page-entry');
  if ((manifest.contributes?.widgets ?? []).some((widget) => widget?.render === 'custom' || /\.html?$/i.test(String(widget?.entry ?? ''))))
    reasons.push('html-iframe-widget');
  reasons.push(...collectLegacyKeys(manifest));
  const worker = path.join(directory, 'dist', 'worker.js');
  if (!fs.existsSync(worker)) reasons.push('build-missing');
  else {
    const digest = sha256(worker);
    const approved = approvals.find((item) => item.pluginId === manifest.id && item.sha256 === digest);
    if (!approved) reasons.push('approved-sha-missing');
  }
  return {
    id: manifest.id,
    path: directory,
    kind: reasons.length ? 'pending-upgrade' : 'executable',
    reasons: [...new Set(reasons)],
  };
}

function inventory() {
  const roots = [
    ...childPluginRoots(path.join(repo, 'examples')),
    ...childPluginRoots(path.join(repo, 'native_apps', 'apps')),
    ...childPluginRoots(path.join(desktop, 'resources', 'model-plugins')),
  ];
  const approvalsPath = path.join(desktop, 'src/main/plugin-host/execution/approved_workers.json');
  const approvals = fs.existsSync(approvalsPath) ? JSON.parse(fs.readFileSync(approvalsPath, 'utf8')) : [];
  const records = roots.map((directory) => inspectPlugin(directory, approvals));
  const ids = new Set();
  for (const record of records) {
    if (!record.id || ids.has(record.id)) throw new Error(`Duplicate plugin id: ${record.id}`);
    ids.add(record.id);
  }
  return records;
}

const records = inventory();
const report = {
  executable: records.filter((record) => record.kind === 'executable').map((record) => record.id),
  'native-trusted': records.filter((record) => record.kind === 'native-trusted').map((record) => record.id),
  'pending-upgrade': records
    .filter((record) => record.kind === 'pending-upgrade')
    .map(({ id, reasons }) => ({ id, reasons })),
};
if (!records.length) throw new Error('No plugin manifests found');
console.log('PLUGIN_INVENTORY ' + JSON.stringify(report));
console.log('plugin platform verification passed');
