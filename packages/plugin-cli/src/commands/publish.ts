import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { nativeReleaseCommit } from '../publish/native_release.js';
import { isNativeManifest } from './native.js';
import { validatePlugin } from './validate.js';
import { packPlugin } from './pack.js';
import { createCatalogEntry } from '../publish/catalog_entry.js';
import {
  displayCommand,
  ensureGitHubCredentials,
  processCommandExecutor,
} from '../publish/github_release.js';
import { plannedMarketplaceCommands, updateMarketplaceCatalog } from '../publish/marketplace.js';
import type {
  CommandExecutor,
  CommandSpec,
  PackedPlugin,
  PublishConfig,
  PublishResult,
} from '../publish/publish_config.js';

export interface PublishOptions {
  config: PublishConfig;
  dryRun?: boolean;
  noPush?: boolean;
  catalogMode?: 'pull-request' | 'direct';
  executor?: CommandExecutor;
  pack?: (rootPath: string) => Promise<PackedPlugin>;
  catalogWorkspace?: string;
}

export async function publish(options: PublishOptions): Promise<PublishResult> {
  const rootPath = path.resolve(options.config.rootPath ?? process.cwd());
  const config = {
    ...options.config,
    catalogMode: options.catalogMode ?? options.config.catalogMode,
  };
  if (config.catalogMode === 'direct' && !config.allowDirectPublish)
    throw new Error('PLUGIN_PUBLISH_DIRECT_CONFIRMATION_REQUIRED');
  if (!isHttpsUrl(config.repository))
    throw new Error('PLUGIN_PUBLISH_CONFIG_INVALID: repository must be https');
  if (!config.marketplace)
    throw new Error('PLUGIN_PUBLISH_CONFIG_INVALID: marketplace is required');

  const manifest = await validatePlugin(rootPath, { checkEntryFiles: false });
  const tag = `v${stringValue(manifest, 'version')}`;
  const native = isNativeManifest(manifest);
  const executor = options.executor ?? processCommandExecutor;
  const commandPlan: string[] = [];
  const run = async (command: CommandSpec) => {
    commandPlan.push(displayCommand(command));
    if (!options.dryRun) return executor.run(command);
    return { stdout: '', stderr: '' };
  };
  if (!options.dryRun && !options.noPush) {
    if ((await ensureGitHubCredentials(executor)) === 'gh')
      commandPlan.push(displayCommand({ command: 'gh', args: ['auth', 'status'] }));
  }
  let resolvedCommit = 'HEAD';
  // Publish the exact production tree for both runtimes. A source HEAD can omit
  // dist/ or include unrelated work from a development branch.
  const staged = !options.pack || native;
  const packed: PackedPlugin =
    staged && !options.dryRun
      ? await packPlugin(rootPath, async (staging) => {
          resolvedCommit = await nativeReleaseCommit(rootPath, staging, tag, run);
        })
      : await (options.pack ?? packPlugin)(rootPath);
  if (!staged && !options.dryRun)
    resolvedCommit = (
      await run({ command: 'git', args: ['rev-parse', 'HEAD'], cwd: rootPath })
    ).stdout.trim();
  if (staged && options.dryRun) {
    commandPlan.push('git commit-tree <package-tree> -m "Release ' + tag + '"');
    resolvedCommit = '<release-commit>';
  }
  const tagArgs = ['tag', '-a', tag, '-m', `Release ${tag}`, ...(staged ? [resolvedCommit] : [])];
  const catalogEntry = createCatalogEntry(manifest, config.repository, tag, resolvedCommit);
  if (
    config.releaseAsset &&
    packed.manifestSha256 &&
    /^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/i.test(config.repository)
  ) {
    const asset = path.basename(packed.archive);
    if (!/^[a-z0-9][a-z0-9._+-]{0,199}\.zip$/i.test(asset))
      throw new Error('PLUGIN_PUBLISH_ASSET_NAME_INVALID');
    catalogEntry.packageUrl =
      config.repository.replace(/\.git$/, '') + '/releases/download/' + tag + '/' + asset;
    catalogEntry.packageSha256 = packed.sha256;
    catalogEntry.manifestSha256 = packed.manifestSha256;
    catalogEntry.signature = packed.signature;
    if (native) catalogEntry.platforms = [process.platform + '-' + process.arch];
  }

  if (options.dryRun) {
    commandPlan.push(
      displayCommand({
        command: 'git',
        args: tagArgs,
        cwd: rootPath,
      })
    );
    if (!options.noPush) {
      commandPlan.push(
        displayCommand({ command: 'git', args: ['push', 'origin', tag], cwd: rootPath })
      );
      if (config.releaseAsset)
        commandPlan.push(
          displayCommand({
            command: 'gh',
            args: ['release', 'create', tag, packed.archive, '--title', tag],
            cwd: rootPath,
          })
        );
      commandPlan.push(...plannedMarketplaceCommands({ ...config, catalogEntry }));
    }
    return {
      tag,
      releaseAssetPath: packed.archive,
      sha256: packed.sha256,
      catalogEntry,
      commands: commandPlan,
    };
  }

  if (options.noPush) {
    await run({ command: 'git', args: tagArgs, cwd: rootPath });
    return {
      tag,
      releaseAssetPath: packed.archive,
      sha256: packed.sha256,
      catalogEntry,
      commands: commandPlan,
    };
  }
  const providedWorkspace = options.catalogWorkspace;
  const workspace =
    providedWorkspace ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-marketplace-')));
  try {
    const marketplace = await updateMarketplaceCatalog({
      catalogRepository: config.catalogRepository,
      catalogBranch: config.catalogBranch,
      catalogMode: config.catalogMode,
      marketplaceId: config.marketplace,
      catalogEntry,
      workspace,
      executor,
      run,
      async publishPackage() {
        await run({ command: 'git', args: tagArgs, cwd: rootPath });
        await run({ command: 'git', args: ['push', 'origin', tag], cwd: rootPath });
        if (config.releaseAsset)
          await run({
            command: 'gh',
            args: ['release', 'create', tag, packed.archive, '--title', tag],
            cwd: rootPath,
          });
      },
    });
    return {
      tag,
      releaseAssetPath: packed.archive,
      sha256: packed.sha256,
      catalogEntry,
      commands: commandPlan,
      marketplace,
    };
  } finally {
    if (!providedWorkspace) await fs.rm(workspace, { recursive: true, force: true });
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function stringValue(manifest: Record<string, unknown>, key: string): string {
  const value = manifest[key];
  if (typeof value !== 'string' || !value)
    throw new Error(`PLUGIN_PUBLISH_MANIFEST_INVALID: ${key} is required`);
  return value;
}

export async function readPublishConfig(rootPath = process.cwd()): Promise<PublishConfig> {
  return JSON.parse(
    await fs.readFile(path.join(rootPath, '.guyantools', 'publish.json'), 'utf8')
  ) as PublishConfig;
}
