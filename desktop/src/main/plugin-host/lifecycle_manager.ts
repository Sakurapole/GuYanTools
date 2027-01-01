import fs from 'fs-extra';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ProcessPlatform } from '@guyantools/plugin-sdk';
import type { PluginStateRetention } from '@/contracts/plugin_state_management';
import type {
  InstalledPluginRecord,
  MarketplacePluginSummary,
  PluginManifest,
  PluginInstallSource,
  PluginInstallProgress,
  PluginPermission,
} from '@/contracts/plugin_host';
import PluginManager from '../../core/plugin_core/plugin_manager';
import { PluginManifestResolver } from './manifest_resolver';
import { PluginPermissionManager } from './permission_manager';
import { PluginRegistry } from './plugin_registry';
import { GitPluginInstaller } from './git_installer';
import { recheckMarketplaceInstall } from './marketplace_releases';
import { downloadMarketplacePackage } from './marketplace_package';
import { PluginPaths } from './plugin_paths';
import { isPluginZipPathSegment, unpackPluginZip } from './zip_installer';
import { resolveBundledProcessExecutable } from './services/process_service';
import { diffPermissionSets } from './permission_matrix';
import {
  evaluatePackageSignaturePolicy,
  readPackageSignature,
  type SignaturePolicy,
} from './plugin_signature';

function nowIso() {
  return new Date().toISOString();
}

export type PluginInstallProgressReporter = (progress: PluginInstallProgress) => void;
export type PluginContractChangedHandler = (
  previous: InstalledPluginRecord | undefined,
  next: PluginManifest
) => Promise<void>;

type MarketplaceInstallSummary = Pick<
  MarketplacePluginSummary,
  | 'id'
  | 'version'
  | 'resolvedCommit'
  | 'permissions'
  | 'capabilities'
  | 'packageSha256'
  | 'packageUrl'
  | 'manifestSha256'
  | 'pluginApiVersion'
  | 'uiApiVersion'
  | 'hostVersionRange'
  | 'signature'
  | 'workerRuntime'
  | 'executionApiVersion'
  | 'runtime'
  | 'trustLevel'
  | 'nativeUi'
> & { [recheckMarketplaceInstall]?: (grants: readonly PluginPermission[]) => Promise<void> };

export interface GitPluginInstallInput {
  url: string;
  ref: string;
  refType: 'branch' | 'tag' | 'commit';
  expected?: MarketplaceInstallSummary;
  marketplaceId?: string;
  approvedPermissions?: PluginPermission[];
}

export interface LocalPluginInstallInput {
  approvedPermissions?: PluginPermission[];
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableSerialize((value as Record<string, unknown>)[key])}`
      )
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hasPluginContractChanged(previous: PluginManifest, next: PluginManifest) {
  return (
    previous.version !== next.version ||
    previous.runtime !== next.runtime ||
    previous.workerRuntime !== next.workerRuntime ||
    previous.executionApiVersion !== next.executionApiVersion ||
    stableSerialize(previous.entry) !== stableSerialize(next.entry) ||
    stableSerialize(previous.bundledProcesses) !== stableSerialize(next.bundledProcesses) ||
    stableSerialize(previous.autoHotkey) !== stableSerialize(next.autoHotkey)
  );
}

export function validateMarketplaceSummary(
  manifest: InstalledPluginRecord['manifest'],
  resolvedCommit: string,
  expected?: MarketplaceInstallSummary,
  packageSha256?: string
) {
  const pin = expected?.packageSha256;
  if (
    pin !== undefined &&
    (typeof pin !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(pin) ||
      typeof packageSha256 !== 'string' ||
      pin.toLowerCase() !== packageSha256.toLowerCase())
  ) {
    throw new Error('PLUGIN_CATALOG_MISMATCH: packageSha256 does not match the downloaded package');
  }
  if (
    expected &&
    (expected.id !== manifest.id ||
      expected.version !== manifest.version ||
      expected.resolvedCommit !== resolvedCommit ||
      (expected.runtime !== undefined && expected.runtime !== manifest.runtime) ||
      (expected.workerRuntime !== undefined && expected.workerRuntime !== manifest.workerRuntime) ||
      (expected.executionApiVersion !== undefined &&
        expected.executionApiVersion !== manifest.executionApiVersion) ||
      (expected.trustLevel !== undefined && expected.trustLevel !== manifest.trustLevel) ||
      (expected.pluginApiVersion !== undefined &&
        expected.pluginApiVersion !== manifest.pluginApiVersion) ||
      (expected.uiApiVersion !== undefined && expected.uiApiVersion !== manifest.uiApiVersion) ||
      (expected.hostVersionRange !== undefined &&
        expected.hostVersionRange !== manifest.hostVersionRange) ||
      (expected.nativeUi !== undefined &&
        stableSerialize(expected.nativeUi) !== stableSerialize(manifest.nativeUi)))
  ) {
    throw new Error(
      'PLUGIN_CATALOG_MISMATCH: catalog summary does not match plugin manifest or commit'
    );
  }
  if (
    expected?.permissions !== undefined &&
    stableSerialize(expected.permissions) !== stableSerialize(manifest.permissions)
  ) {
    throw new Error(
      'PLUGIN_CATALOG_MISMATCH: catalog permission summary does not match plugin manifest'
    );
  }
  if (
    expected?.capabilities !== undefined &&
    stableSerialize(expected.capabilities) !== stableSerialize(manifest.capabilities)
  ) {
    throw new Error(
      'PLUGIN_CATALOG_MISMATCH: catalog capability summary does not match plugin manifest'
    );
  }
}

/**
 * Install lifecycle never auto-approves permissions.
 * Callers must pass an explicit approved list (possibly empty pending user confirmation).
 */
export class PluginLifecycleManager {
  private readonly installing = new Set<string>();
  private readonly downloads = new AbortController();

  cancelDownloads() {
    this.downloads.abort();
  }

  constructor(
    private readonly registry: PluginRegistry,
    private readonly manifestResolver: PluginManifestResolver,
    private readonly permissionManager: PluginPermissionManager,
    private readonly pluginManager: PluginManager,
    private readonly pluginBaseDir: string,
    private readonly pluginPaths = new PluginPaths(path.dirname(pluginBaseDir)),
    private readonly gitInstaller = new GitPluginInstaller(),
    private readonly signaturePolicy: () => SignaturePolicy = () => 'warn',
    private readonly onContractChanged?: PluginContractChangedHandler,
    private readonly beforeRuntimeReplacement?: (
      pluginId: string,
      source?: PluginInstallSource
    ) => Promise<void>,
    private readonly chooseWorker?: (
      manifest: PluginManifest,
      source: PluginInstallSource,
      worker?: string
    ) => Promise<void>
  ) {}

  private async handleContractChange(
    previous: InstalledPluginRecord | undefined,
    next: PluginManifest
  ) {
    if (previous?.installSource.type === 'builtin') return;
    if (previous && !hasPluginContractChanged(previous.manifest, next)) return;
    // A missing registration can come from either an uninstall or a retired runtime.
    await this.onContractChanged?.(previous, next);
  }

  async installFromPackage(
    packageName: string,
    input: LocalPluginInstallInput = {}
  ): Promise<InstalledPluginRecord> {
    await this.pluginManager.install([packageName], { isDev: false });

    const packageDir = path.join(this.pluginBaseDir, 'node_modules', packageName);
    const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromDirectory(
      packageDir,
      { allowTrustedNative: true }
    );
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    const approvedPermissions = input.approvedPermissions ?? [];
    this.permissionManager.validateApprovedPermissions(manifest, approvedPermissions);

    const previous = this.registry.get(manifest.id);
    const installSource: PluginInstallSource = { type: 'npm', value: packageName };
    await this.chooseWorker?.(manifest, installSource, resolvedEntryPaths.worker);
    if (this.registry.get(manifest.id) !== previous) throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
    if (previous) await this.beforeRuntimeReplacement?.(manifest.id);
    await this.handleContractChange(previous, manifest);

    const record: InstalledPluginRecord = {
      manifest,
      enabled: false,
      status: 'resolved',
      installSource,
      resolvedEntryPaths,
      approvedPermissions,
      packageName,
      installedAt: nowIso(),
      updatedAt: nowIso(),
    };

    return this.registry.upsert(record);
  }

  async registerLocalPlugin(
    inputPath: string,
    input: LocalPluginInstallInput = {}
  ): Promise<InstalledPluginRecord> {
    const normalizedPath = path.resolve(inputPath);
    if (!(await fs.pathExists(normalizedPath))) {
      throw new Error(`Plugin path not found: ${normalizedPath}`);
    }

    const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromPath(
      normalizedPath,
      {
        allowTrustedNative: true,
      }
    );
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    const approvedPermissions = input.approvedPermissions ?? [];
    this.permissionManager.validateApprovedPermissions(manifest, approvedPermissions);
    const previous = this.registry.get(manifest.id);
    const installSource: PluginInstallSource = { type: 'local', value: normalizedPath };
    await this.chooseWorker?.(manifest, installSource, resolvedEntryPaths.worker);
    if (this.registry.get(manifest.id) !== previous) throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
    if (previous) await this.beforeRuntimeReplacement?.(manifest.id);
    await this.handleContractChange(previous, manifest);

    const record: InstalledPluginRecord = {
      manifest,
      enabled: false,
      status: 'resolved',
      installSource,
      resolvedEntryPaths,
      approvedPermissions,
      localPath: normalizedPath,
      installedAt: nowIso(),
      updatedAt: nowIso(),
    };

    return this.registry.upsert(record);
  }

  async updateLocal(
    pluginId: string,
    approvedPermissions?: PluginPermission[]
  ): Promise<InstalledPluginRecord> {
    const current = this.registry.get(pluginId);
    if (!current || current.installSource.type !== 'local') {
      throw new Error('Plugin ' + pluginId + ' is not a local directory installation');
    }
    const sourcePath = current.localPath ?? current.installSource.value;
    if (!sourcePath) throw new Error('Plugin ' + pluginId + ' has no local source path');
    const normalizedPath = path.resolve(sourcePath);
    if (!(await fs.pathExists(normalizedPath))) {
      throw new Error('Plugin path not found: ' + normalizedPath);
    }

    const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromPath(
      normalizedPath,
      { allowTrustedNative: true }
    );
    if (manifest.id !== pluginId) throw new Error('PLUGIN_UPDATE_ID_MISMATCH');
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    const nextPermissions =
      approvedPermissions ??
      current.approvedPermissions.filter((permission) => manifest.permissions.includes(permission));
    this.permissionManager.validateApprovedPermissions(manifest, nextPermissions);
    const installSource: PluginInstallSource = {
      ...current.installSource,
      value: normalizedPath,
    };
    await this.chooseWorker?.(manifest, installSource, resolvedEntryPaths.worker);
    if (this.registry.get(pluginId) !== current) throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
    await this.beforeRuntimeReplacement?.(pluginId);
    await this.handleContractChange(current, manifest);

    return this.registry.upsert({
      ...current,
      manifest,
      installSource,
      resolvedEntryPaths,
      approvedPermissions: nextPermissions,
      localPath: normalizedPath,
      enabled: current.enabled,
      status: current.enabled ? 'resolved' : current.status,
      error: undefined,
    });
  }

  async inspectLocalPlugin(record: InstalledPluginRecord) {
    const sourcePath = record.localPath ?? record.installSource.value;
    if (!sourcePath) throw new Error('Plugin ' + record.manifest.id + ' has no local source path');
    const normalizedPath = path.resolve(sourcePath);
    const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromPath(
      normalizedPath,
      { allowTrustedNative: true }
    );
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    return {
      sourcePath: normalizedPath,
      manifest,
      resolvedEntryPaths,
      changed:
        !isDeepStrictEqual(record.manifest, manifest) ||
        !isDeepStrictEqual(record.resolvedEntryPaths, resolvedEntryPaths),
    };
  }

  private async verifyPackagedPrograms(root: string, manifest: PluginManifest) {
    for (const [id, tool] of Object.entries(manifest.bundledProcesses ?? {})) {
      for (const [platform, entry] of Object.entries(tool.platforms ?? {})) {
        const hash = tool.sha256?.[platform as ProcessPlatform];
        if (
          !hash ||
          !(await resolveBundledProcessExecutable(root, entry, hash, platform === 'node-service'))
        )
          throw new Error(`PLUGIN_ZIP_EXECUTABLE_INVALID: 插件包内程序校验失败 (${id})`);
      }
    }
  }

  async installFromZip(inputPath: string, reportProgress?: PluginInstallProgressReporter) {
    if (typeof inputPath !== 'string' || !path.isAbsolute(inputPath))
      throw new Error('PLUGIN_ZIP_FILE_REQUIRED: 请选择本地 ZIP 文件');
    const source = path.normalize(inputPath);
    await this.pluginPaths.initialize();
    const staging = await fs.mkdtemp(path.join(this.pluginPaths.packages, '.zip-install-'));
    try {
      reportProgress?.({ phase: 'extracting', progress: 0.15 });
      const { root, sha256 } = await unpackPluginZip(source, staging);
      reportProgress?.({ phase: 'validating', progress: 0.5 });
      const { manifest } = await this.manifestResolver.resolveFromDirectory(root, {
        allowTrustedNative: true,
      });
      this.permissionManager.validateManifest(manifest);
      this.permissionManager.validateCompatibility(manifest);
      if (!isPluginZipPathSegment(manifest.id))
        throw new Error('PLUGIN_ZIP_INVALID_ID: 插件 ID 不能用作安装目录');

      await this.verifyPackagedPrograms(root, manifest);

      const detached = await readPackageSignature(path.dirname(source));
      const signature =
        detached?.pluginId === manifest.id && detached.version === manifest.version
          ? detached
          : null;
      const { verified, warning } = evaluatePackageSignaturePolicy(
        this.signaturePolicy(),
        signature,
        sha256
      );
      return await this.commitZipInstall(
        manifest,
        root,
        source,
        { sha256, signatureVerified: verified, signatureWarning: warning },
        reportProgress
      );
    } finally {
      await fs.remove(staging).catch((error: unknown) => {
        console.warn('[plugin-host] ZIP staging cleanup failed', error);
      });
    }
  }

  private async commitZipInstall(
    manifest: PluginManifest,
    extracted: string,
    source: string,
    archive: NonNullable<PluginInstallSource['archive']>,
    reportProgress?: PluginInstallProgressReporter
  ) {
    const id = manifest.id;
    if (this.installing.has(id)) throw new Error('PLUGIN_INSTALL_IN_PROGRESS');
    const previous = this.registry.get(id);
    if (previous?.installSource.type === 'marketplace' || previous?.installSource.type === 'builtin')
      throw new Error('PLUGIN_INSTALL_SOURCE_CONFLICT: 请从现有插件的来源更新');

    this.installing.add(id);
    const destination = this.pluginPaths.packageVersion(id, 'zip-' + randomUUID());
    let moved = false;
    let installed = false;
    try {
      const installSource: PluginInstallSource = { type: 'zip', value: source, archive };
      const worker = manifest.entry.worker && path.resolve(extracted, manifest.entry.worker);
      await this.chooseWorker?.(manifest, installSource, worker);
      if (this.registry.get(id) !== previous) throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
      await fs.ensureDir(path.dirname(destination));
      await fs.rename(extracted, destination);
      moved = true;
      const resolvedEntryPaths = await this.manifestResolver.resolveEntryPaths(destination, manifest);
      if (previous) await this.beforeRuntimeReplacement?.(id);
      await this.handleContractChange(previous, manifest);
      if (this.registry.get(id) !== previous) throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
      reportProgress?.({ phase: 'registering', progress: 0.9, pluginId: id });
      const timestamp = nowIso();
      const record = await this.registry.upsert({
        manifest,
        enabled: false,
        status: 'resolved',
        installSource,
        resolvedEntryPaths,
        approvedPermissions: [],
        localPath: destination,
        packageSha256: archive.sha256,
        signatureVerified: archive.signatureVerified,
        signatureWarning: archive.signatureWarning,
        installedAt: previous?.installedAt ?? timestamp,
        updatedAt: timestamp,
      });
      installed = true;
      const old = previous?.installSource.type === 'zip' ? previous.localPath : undefined;
      if (
        old &&
        path.dirname(old) === path.dirname(destination) &&
        /^zip-[a-f0-9-]+$/.test(path.basename(old))
      )
        await fs.remove(old).catch((error: unknown) => {
          console.warn('[plugin-host] ZIP version cleanup failed', error);
        });
      reportProgress?.({ phase: 'completed', progress: 1, pluginId: id });
      return record;
    } finally {
      if (moved && !installed)
        await fs.remove(destination).catch((error: unknown) => {
          console.warn('[plugin-host] ZIP version cleanup failed', error);
        });
      this.installing.delete(id);
    }
  }

  async restoreWorkerEntry(record: InstalledPluginRecord): Promise<InstalledPluginRecord> {
    const { manifest, installSource, resolvedEntryPaths } = record;
    if (!manifest.entry.worker || resolvedEntryPaths.worker) return record;

    // 旧注册表只保存了 UI 路径。按安装时的清单恢复，避免采纳磁盘上未经审批的变更。
    let root: string;
    if (installSource.type === 'git' || installSource.type === 'marketplace') {
      root = this.pluginPaths.currentPath(manifest.id);
    } else if (installSource.type === 'npm') {
      const name = record.packageName ?? installSource.value;
      if (!name) throw new Error(`PLUGIN_INSTALL_SOURCE_INVALID: ${manifest.id}`);
      root = path.join(this.pluginBaseDir, 'node_modules', name);
    } else {
      const source = record.localPath ?? (installSource.type === 'zip' ? undefined : installSource.value);
      if (!source || !path.isAbsolute(source)) {
        throw new Error(`PLUGIN_INSTALL_SOURCE_INVALID: ${manifest.id}`);
      }
      root = await this.manifestResolver.resolveDirectory(source);
    }

    const paths = await this.manifestResolver.resolveEntryPaths(root, manifest);
    return this.registry.upsert({ ...record, resolvedEntryPaths: paths });
  }

  async approvePermissions(pluginId: string, approvedPermissions: PluginPermission[]) {
    const current = this.registry.get(pluginId);
    if (!current) {
      throw new Error(`Plugin ${pluginId} is not registered`);
    }
    this.permissionManager.validateManifest(current.manifest);
    this.permissionManager.validateCompatibility(current.manifest);
    this.permissionManager.validateApprovedPermissions(current.manifest, approvedPermissions);
    return this.registry.upsert({
      ...current,
      approvedPermissions: [...approvedPermissions],
      status: current.enabled ? 'enabled' : 'resolved',
    });
  }

  /** Permissions newly declared by an update that are not yet approved. */
  getPendingPermissionDiff(pluginId: string): PluginPermission[] {
    const current = this.registry.get(pluginId);
    if (!current) return [];
    return diffPermissionSets(current.manifest.permissions, current.approvedPermissions);
  }

  async installFromGit(
    input: GitPluginInstallInput,
    reportProgress?: PluginInstallProgressReporter,
    updating?: InstalledPluginRecord
  ): Promise<InstalledPluginRecord> {
    const expected = input.expected;
    const requested = input.approvedPermissions?.slice();
    if (
      expected?.packageUrl !== undefined &&
      (!input.marketplaceId || !expected[recheckMarketplaceInstall])
    )
      throw new Error('PLUGIN_MARKETPLACE_SOURCE_CONFLICT');
    const tempDir = await this.pluginPaths.createTemp('guyantools-plugin-install-');
    let installingId: string | undefined;
    try {
      const download = expected?.packageUrl !== undefined;
      reportProgress?.({ phase: download ? 'downloading' : 'cloning', progress: 0.1 });
      const result = download
        ? await downloadMarketplacePackage(
            { ...expected, repository: input.url, ref: input.ref, refType: input.refType },
            tempDir,
            (fraction) =>
              reportProgress?.({
                phase: fraction === 1 ? 'extracting' : 'downloading',
                progress: 0.1 + fraction * 0.32,
                pluginId: expected.id,
              }),
            this.downloads.signal
          )
        : {
            root: tempDir,
            ...(await this.gitInstaller.install({
              url: input.url,
              ref: input.ref,
              refType: input.refType,
              destination: tempDir,
            })),
          };
      reportProgress?.({ phase: 'validating', progress: 0.5 });
      const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromDirectory(
        result.root,
        {
          allowTrustedNative: true,
        }
      );
      this.permissionManager.validateManifest(manifest);
      this.permissionManager.validateCompatibility(manifest);
      validateMarketplaceSummary(manifest, result.resolvedCommit, expected, result.packageSha256);
      if (!isPluginZipPathSegment(manifest.id)) throw new Error('PLUGIN_INSTALL_INVALID_ID');
      if (download) await this.verifyPackagedPrograms(result.root, manifest);
      if (this.installing.has(manifest.id)) throw new Error('PLUGIN_INSTALL_IN_PROGRESS');
      installingId = manifest.id;
      this.installing.add(installingId);
      const existing = this.registry.get(manifest.id);
      if (existing?.installSource.type === 'builtin')
        throw new Error('PLUGIN_INSTALL_SOURCE_CONFLICT');
      if (
        existing?.installSource.type === 'marketplace' &&
        (!expected?.[recheckMarketplaceInstall] ||
          existing.installSource.marketplaceId !== input.marketplaceId)
      ) {
        throw new Error('PLUGIN_MARKETPLACE_SOURCE_CONFLICT');
      }
      if (input.marketplaceId && !expected)
        throw new Error('PLUGIN_CATALOG_MISMATCH: missing marketplace pin');
      const signature = download
        ? expected.signature
          ? {
              ...expected.signature,
              pluginId: manifest.id,
              version: manifest.version,
              packageSha256: result.packageSha256,
            }
          : null
        : await readPackageSignature(result.root);
      const signatureResult = evaluatePackageSignaturePolicy(
        this.signaturePolicy(),
        signature,
        result.packageSha256
      );
      // Explicit empty default: never auto-approve.
      if (updating && updating.manifest.id !== manifest.id)
        throw new Error('PLUGIN_UPDATE_ID_MISMATCH');
      const approvedPermissions =
        requested ??
        updating?.approvedPermissions.filter((permission) =>
          manifest.permissions.includes(permission)
        ) ??
        [];
      this.permissionManager.validateApprovedPermissions(manifest, approvedPermissions);
      const installSource: PluginInstallSource = {
        type: input.marketplaceId ? 'marketplace' : 'git',
        ...(input.marketplaceId && { marketplaceId: input.marketplaceId, pluginId: manifest.id }),
        url: input.url,
        ref: input.ref,
        refType: input.refType,
        resolvedCommit: result.resolvedCommit,
        ...(download && {
          archive: {
            sha256: result.packageSha256,
            signatureVerified: signatureResult.verified,
            signatureWarning: signatureResult.warning,
          },
        }),
      };
      await this.chooseWorker?.(manifest, installSource, resolvedEntryPaths.worker);
      if (!download) {
        const versionPath = this.pluginPaths.packageVersion(manifest.id, result.resolvedCommit);
        await fs.ensureDir(path.dirname(versionPath));
        if (!(await fs.pathExists(versionPath))) {
          await fs.copy(result.root, versionPath, { dereference: true });
        }
      }
      await expected?.[recheckMarketplaceInstall]?.(approvedPermissions);
      if (updating && this.registry.get(manifest.id) !== updating)
        throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
      reportProgress?.({ phase: 'activating', progress: 0.75, pluginId: manifest.id });
      // A cached directory can differ from the checkout whose commit and digest were verified.
      if (this.registry.get(manifest.id) !== existing)
        throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
      if (existing) await this.beforeRuntimeReplacement?.(manifest.id, installSource);
      const record = await this.pluginPaths.activate(
        manifest.id,
        result.root,
        async (destination) => {
          const activated = await this.manifestResolver.resolveFromDirectory(destination, {
            allowTrustedNative: true,
          });
          if (!isDeepStrictEqual(activated.manifest, manifest))
            throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
          await expected?.[recheckMarketplaceInstall]?.(approvedPermissions);
          // Keep settings during a confirmed switch or marketplace upgrade. Recheck grants separately.
          if (!download || !existing) await this.handleContractChange(existing, activated.manifest);
          const timestamp = nowIso();
          reportProgress?.({ phase: 'registering', progress: 0.9, pluginId: manifest.id });
          return this.registry.upsert({
            manifest: activated.manifest,
            enabled: false,
            status: 'resolved',
            installSource,
            resolvedEntryPaths: activated.resolvedEntryPaths,
            approvedPermissions,
            packageSha256: result.packageSha256,
            signatureVerified: signatureResult.verified,
            signatureWarning: signatureResult.warning,
            installedAt: existing?.installedAt ?? timestamp,
            updatedAt: timestamp,
          });
        }
      );
      reportProgress?.({ phase: 'completed', progress: 1, pluginId: manifest.id });
      return record;
    } finally {
      if (installingId) this.installing.delete(installingId);
      await fs.remove(tempDir);
    }
  }

  async update(
    pluginId: string,
    reportProgress?: PluginInstallProgressReporter,
    approvedPermissions?: PluginPermission[]
  ) {
    const current = this.registry.get(pluginId);
    if (
      !current ||
      current.installSource.type !== 'git' ||
      !current.installSource.url ||
      !current.installSource.ref ||
      !current.installSource.refType
    ) {
      throw new Error(`Plugin ${pluginId} is not a Git installation`);
    }
    return this.installFromGit(
      {
        url: current.installSource.url,
        ref: current.installSource.ref,
        refType: current.installSource.refType,
        // Preserve previously approved set only; new permissions require re-approval.
        approvedPermissions,
      },
      reportProgress,
      current
    );
  }

  async rollback(
    pluginId: string,
    beforeActivate: (candidate: InstalledPluginRecord) => Promise<void>
  ) {
    const current = this.registry.get(pluginId);
    if (!current) throw new Error(`Plugin ${pluginId} is not registered`);
    const previousPath = `${this.pluginPaths.currentPath(pluginId)}.previous`;
    if (!(await fs.pathExists(previousPath)))
      throw new Error(`Plugin ${pluginId} has no previous version`);
    const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromDirectory(
      previousPath,
      { allowTrustedNative: true }
    );
    if (manifest.id !== pluginId) throw new Error('PLUGIN_ROLLBACK_ID_MISMATCH');
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    const approvedPermissions = current.approvedPermissions.filter((permission) =>
      manifest.permissions.includes(permission)
    );
    this.permissionManager.validateApprovedPermissions(manifest, approvedPermissions);
    const installSource: PluginInstallSource = {
      ...current.installSource,
      resolvedCommit: undefined,
      archive: undefined,
      workerConsent: undefined,
    };
    await this.chooseWorker?.(manifest, installSource, resolvedEntryPaths.worker);
    if (this.registry.get(pluginId) !== current) throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
    await beforeActivate({
      ...current,
      installSource,
      manifest,
      resolvedEntryPaths,
      approvedPermissions,
      packageSha256: undefined,
      signatureVerified: false,
    });
    return this.pluginPaths.activate(pluginId, previousPath, async (destination) => {
      const resolved = await this.manifestResolver.resolveFromDirectory(destination, {
        allowTrustedNative: true,
      });
      if (current.installSource.type !== 'marketplace')
        await this.handleContractChange(current, resolved.manifest);
      return this.registry.upsert({
        ...current,
        manifest: resolved.manifest,
        approvedPermissions,
        // The previous directory has no recorded commit or digest of its own.
        installSource,
        packageSha256: undefined,
        signatureVerified: false,
        signatureWarning: undefined,
        resolvedEntryPaths: resolved.resolvedEntryPaths,
        status: 'disabled',
        enabled: false,
      });
    });
  }

  async uninstall(pluginId: string, retention: PluginStateRetention = 'remove') {
    await this.disable(pluginId);
    await this.pluginPaths.remove(pluginId, retention);
    await this.registry.remove(pluginId);
  }

  async enable(pluginId: string) {
    const current = this.registry.get(pluginId);
    if (!current) {
      throw new Error(`Plugin ${pluginId} is not registered`);
    }

    this.permissionManager.validateManifest(current.manifest);
    this.permissionManager.validateCompatibility(current.manifest);
    this.permissionManager.validateApprovedPermissions(
      current.manifest,
      current.approvedPermissions
    );

    // Partial approval is allowed: unapproved permissions are denied at IPC time.
    return this.registry.updateStatus(pluginId, 'enabled', true, undefined);
  }

  async disable(pluginId: string) {
    return this.registry.updateStatus(pluginId, 'disabled', false, undefined);
  }
}
