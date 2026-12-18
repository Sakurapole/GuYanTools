import fs from 'fs-extra';
import path from 'path';
import type {
  InstalledPluginRecord,
  MarketplacePluginSummary,
  PluginManifest,
  PluginInstallProgress,
  PluginPermission,
} from '@/contracts/plugin_host';
import PluginManager from '../../core/plugin_core/plugin_manager';
import { PluginManifestResolver } from './manifest_resolver';
import { PluginPermissionManager } from './permission_manager';
import { PluginRegistry } from './plugin_registry';
import { GitPluginInstaller } from './git_installer';
import { recheckMarketplaceInstall } from './marketplace_releases';
import { PluginPaths } from './plugin_paths';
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
  previous: InstalledPluginRecord,
  next: PluginManifest
) => Promise<void>;

type MarketplaceInstallSummary = Pick<
  MarketplacePluginSummary,
  'id' | 'version' | 'resolvedCommit' | 'permissions' | 'capabilities' | 'packageSha256'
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
    stableSerialize(previous.bundledProcesses) !== stableSerialize(next.bundledProcesses)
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
      expected.resolvedCommit !== resolvedCommit)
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
  constructor(
    private readonly registry: PluginRegistry,
    private readonly manifestResolver: PluginManifestResolver,
    private readonly permissionManager: PluginPermissionManager,
    private readonly pluginManager: PluginManager,
    private readonly pluginBaseDir: string,
    private readonly pluginPaths = new PluginPaths(path.dirname(pluginBaseDir)),
    private readonly gitInstaller = new GitPluginInstaller(),
    private readonly signaturePolicy: () => SignaturePolicy = () => 'warn',
    private readonly onContractChanged?: PluginContractChangedHandler
  ) {}

  private async handleContractChange(
    previous: InstalledPluginRecord | undefined,
    next: PluginManifest
  ) {
    if (previous?.installSource.type === 'builtin') return;
    if (previous && !hasPluginContractChanged(previous.manifest, next)) return;
    // A new install may be replacing a retired registry entry. Clear any
    // orphaned v2/legacy state instead of letting PluginStateStore revive it.
    await this.onContractChanged?.(previous, next);
  }

  async installFromPackage(
    packageName: string,
    input: LocalPluginInstallInput = {}
  ): Promise<InstalledPluginRecord> {
    await this.pluginManager.install([packageName], { isDev: false });

    const packageDir = path.join(this.pluginBaseDir, 'node_modules', packageName);
    const { manifest, resolvedEntryPaths } =
      await this.manifestResolver.resolveFromDirectory(packageDir);
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    const approvedPermissions = input.approvedPermissions ?? [];
    this.permissionManager.validateApprovedPermissions(manifest, approvedPermissions);

    await this.handleContractChange(this.registry.get(manifest.id), manifest);

    const record: InstalledPluginRecord = {
      manifest,
      enabled: false,
      status: 'resolved',
      installSource: { type: 'npm', value: packageName },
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

    const { manifest, resolvedEntryPaths } =
      await this.manifestResolver.resolveFromPath(normalizedPath);
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    const approvedPermissions = input.approvedPermissions ?? [];
    this.permissionManager.validateApprovedPermissions(manifest, approvedPermissions);
    await this.handleContractChange(this.registry.get(manifest.id), manifest);

    const record: InstalledPluginRecord = {
      manifest,
      enabled: false,
      status: 'resolved',
      installSource: { type: 'local', value: normalizedPath },
      resolvedEntryPaths,
      approvedPermissions,
      localPath: normalizedPath,
      installedAt: nowIso(),
      updatedAt: nowIso(),
    };

    return this.registry.upsert(record);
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
      const source = record.localPath ?? installSource.value;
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
    const tempDir = await this.pluginPaths.createTemp('guyantools-plugin-git-');
    try {
      reportProgress?.({ phase: 'cloning', progress: 0.2 });
      const result = await this.gitInstaller.install({
        url: input.url,
        ref: input.ref,
        refType: input.refType,
        destination: tempDir,
      });
      reportProgress?.({ phase: 'validating', progress: 0.5 });
      const { manifest } = await this.manifestResolver.resolveFromDirectory(tempDir);
      this.permissionManager.validateManifest(manifest);
      this.permissionManager.validateCompatibility(manifest);
      validateMarketplaceSummary(manifest, result.resolvedCommit, expected, result.packageSha256);
      const existing = this.registry.get(manifest.id);
      if (
        existing?.installSource.type === 'marketplace' &&
        (!expected?.[recheckMarketplaceInstall] ||
          existing.installSource.marketplaceId !== input.marketplaceId)
      ) {
        throw new Error('PLUGIN_MARKETPLACE_SOURCE_CONFLICT');
      }
      if (input.marketplaceId && !expected)
        throw new Error('PLUGIN_CATALOG_MISMATCH: missing marketplace pin');
      const signature = await readPackageSignature(tempDir);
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
      const versionPath = this.pluginPaths.packageVersion(manifest.id, result.resolvedCommit);
      await fs.ensureDir(path.dirname(versionPath));
      if (!(await fs.pathExists(versionPath))) {
        await fs.copy(tempDir, versionPath, { dereference: true });
      }
      await expected?.[recheckMarketplaceInstall]?.(approvedPermissions);
      if (updating && this.registry.get(manifest.id) !== updating)
        throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
      reportProgress?.({ phase: 'activating', progress: 0.75, pluginId: manifest.id });
      // A cached directory can differ from the checkout whose commit and digest were verified.
      const activated = await this.pluginPaths.activate(manifest.id, tempDir);
      const activatedManifest = await this.manifestResolver.resolveFromDirectory(
        activated.destination
      );
      await this.handleContractChange(
        this.registry.get(activatedManifest.manifest.id),
        activatedManifest.manifest
      );
      const timestamp = nowIso();
      reportProgress?.({ phase: 'registering', progress: 0.9, pluginId: manifest.id });
      const record = await this.registry.upsert({
        manifest: activatedManifest.manifest,
        enabled: false,
        status: 'resolved',
        installSource: input.marketplaceId
          ? {
              type: 'marketplace',
              marketplaceId: input.marketplaceId,
              pluginId: manifest.id,
              url: input.url,
              ref: input.ref,
              refType: input.refType,
              resolvedCommit: result.resolvedCommit,
            }
          : {
              type: 'git',
              url: input.url,
              ref: input.ref,
              refType: input.refType,
              resolvedCommit: result.resolvedCommit,
            },
        resolvedEntryPaths: activatedManifest.resolvedEntryPaths,
        approvedPermissions,
        packageSha256: result.packageSha256,
        signatureVerified: signatureResult.verified,
        signatureWarning: signatureResult.warning,
        installedAt: timestamp,
        updatedAt: timestamp,
      });
      reportProgress?.({ phase: 'completed', progress: 1, pluginId: manifest.id });
      return record;
    } finally {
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
    const { manifest, resolvedEntryPaths } =
      await this.manifestResolver.resolveFromDirectory(previousPath);
    if (manifest.id !== pluginId) throw new Error('PLUGIN_ROLLBACK_ID_MISMATCH');
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    const approvedPermissions = current.approvedPermissions.filter((permission) =>
      manifest.permissions.includes(permission)
    );
    this.permissionManager.validateApprovedPermissions(manifest, approvedPermissions);
    // Check ownership, grants, backend availability and the actual bytes before replacing the current tree.
    await beforeActivate({
      ...current,
      manifest,
      resolvedEntryPaths,
      approvedPermissions,
      packageSha256: undefined,
      signatureVerified: false,
    });
    const activated = await this.pluginPaths.activate(pluginId, previousPath);
    const resolved = await this.manifestResolver.resolveFromDirectory(activated.destination);
    await this.handleContractChange(current, resolved.manifest);
    return this.registry.upsert({
      ...current,
      manifest: resolved.manifest,
      approvedPermissions,
      // The previous directory has no recorded commit or digest of its own.
      installSource: { ...current.installSource, resolvedCommit: undefined },
      packageSha256: undefined,
      signatureVerified: false,
      signatureWarning: undefined,
      resolvedEntryPaths: resolved.resolvedEntryPaths,
      status: 'disabled',
      enabled: false,
    });
  }

  async uninstall(pluginId: string) {
    await this.disable(pluginId);
    await this.pluginPaths.remove(pluginId);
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
