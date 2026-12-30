import fs from 'node:fs/promises';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import path from 'node:path';
import { displayCommand } from './github_release.js';
import type {
  CommandExecutor,
  CommandResult,
  CommandSpec,
  MarketplaceCatalogEntry,
  MarketplacePublishResult,
} from './publish_config.js';

const DEFAULT_CATALOG_REPOSITORY = 'Sakurapole/guyantools-plugin-marketplace';

interface MarketplaceCatalog {
  schemaVersion: '1.0';
  marketplaceId: string;
  name: string;
  plugins: MarketplaceCatalogEntry[];
  generatedAt?: string;
  signature?: MarketplaceCatalogEntry['signature'];
}

export interface MarketplaceUpdateOptions {
  catalogRepository?: string;
  catalogBranch?: string;
  catalogMode: 'pull-request' | 'direct';
  marketplaceId: string;
  catalogEntry: MarketplaceCatalogEntry;
  workspace: string;
  executor: CommandExecutor;
  publishPackage?: () => Promise<void>;
  run(command: CommandSpec): Promise<CommandResult>;
}

/** Merge only one identity. Never retag a version or erase its rollback history. */
export function mergeRelease(catalog: MarketplaceCatalog, entry: MarketplaceCatalogEntry) {
  if (
    !/^[a-z0-9][a-z0-9.-]*$/.test(entry.id) ||
    !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?(?:\+[a-z0-9.-]+)?$/iu.test(entry.version) ||
    entry.releases !== undefined
  )
    throw new Error('PLUGIN_PUBLISH_IDENTITY_INVALID');
  const index = catalog.plugins.findIndex((plugin) => plugin.id === entry.id);
  if (index === -1) {
    catalog.plugins.push(entry);
    return;
  }
  const { releases = [], ...current } = catalog.plugins[index];
  if (current.repository !== entry.repository)
    throw new Error('PLUGIN_PUBLISH_REPOSITORY_MISMATCH: ' + entry.id);
  if ([current, ...releases].some((release) => release.version === entry.version))
    throw new Error('PLUGIN_PUBLISH_VERSION_EXISTS: ' + entry.id + '@' + entry.version);
  if (releases.length >= 100) throw new Error('PLUGIN_PUBLISH_HISTORY_LIMIT: ' + entry.id);
  catalog.plugins[index] = { ...entry, releases: [current, ...releases] };
}

export async function updateMarketplaceCatalog(
  options: MarketplaceUpdateOptions
): Promise<MarketplacePublishResult> {
  const repository = normalizeRepository(options.catalogRepository ?? DEFAULT_CATALOG_REPOSITORY);
  const branch = options.catalogBranch ?? 'main';
  await options.run({
    command: 'gh',
    args: [
      'repo',
      'clone',
      repository,
      options.workspace,
      '--',
      '--branch',
      branch,
      '--single-branch',
    ],
  });
  const catalogPath = path.join(options.workspace, 'catalog.json');
  const catalog = validateCatalog(JSON.parse(await fs.readFile(catalogPath, 'utf8')));
  if (catalog.marketplaceId !== options.marketplaceId)
    throw new Error('PLUGIN_PUBLISH_CATALOG_MISMATCH: marketplace id does not match catalog');

  if (options.catalogMode === 'direct') {
    const permissions = await options.run({
      command: 'gh',
      args: ['api', `repos/${repository}`, '--jq', '.permissions.push'],
    });
    if (permissions.stdout.trim() !== 'true')
      throw new Error(
        'PLUGIN_PUBLISH_CATALOG_WRITE_DENIED: direct publication requires repository push permission'
      );
  }

  const entry = options.catalogEntry;
  const { signature, ...original } = catalog;
  if (signature) {
    const key = createPublicKey(signature.publicKey);
    if (
      signature.algorithm !== 'ed25519' ||
      key.asymmetricKeyType !== 'ed25519' ||
      !verify(
        null,
        Buffer.from(JSON.stringify(original)),
        key,
        Buffer.from(signature.signature, 'base64')
      )
    )
      throw new Error('PLUGIN_PUBLISH_CATALOG_SIGNATURE_INVALID');
    if (!entry.signature || !entry.packageUrl || !entry.packageSha256)
      throw new Error(
        'PLUGIN_PUBLISH_SIGNED_RELEASE_REQUIRED: set GUYANTOOLS_PLUGIN_SIGNING_KEY and releaseAsset'
      );
  }
  mergeRelease(catalog, options.catalogEntry);
  catalog.generatedAt = new Date().toISOString();
  const proposal = signature && options.catalogMode === 'pull-request';
  const files: string[] = [];
  const write = async (file: string, value: unknown) => {
    const target = path.join(options.workspace, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, JSON.stringify(value, null, 2) + '\n');
    files.push(file);
  };
  if (proposal) {
    // Only the catalog owner can sign a new index. A PR proposes a single reviewed version.
    await write('submissions/' + entry.id + '-' + entry.version + '.json', entry);
  } else {
    if (signature) {
      const pem = process.env.GUYANTOOLS_CATALOG_SIGNING_KEY;
      if (!pem) throw new Error('PLUGIN_PUBLISH_SIGNED_CATALOG_REQUIRES_SIGNER');
      const key = createPrivateKey(pem);
      if (!createPublicKey(key).equals(createPublicKey(signature.publicKey)))
        throw new Error('PLUGIN_PUBLISH_CATALOG_SIGNER_MISMATCH');
      delete catalog.signature;
      catalog.signature = {
        ...signature,
        signedAt: new Date().toISOString(),
        signature: sign(null, Buffer.from(JSON.stringify(catalog)), key).toString('base64'),
      };
      await write(
        'plugins/' + entry.id + '.json',
        catalog.plugins.find((item) => item.id === entry.id)
      );
    }
    await write('catalog.json', catalog);
  }
  await options.publishPackage?.();

  if (options.catalogMode === 'direct') {
    await options.run({ command: 'git', args: ['add', ...files], cwd: options.workspace });
    await options.run({
      command: 'git',
      args: ['commit', '-m', `Publish ${options.catalogEntry.id} ${options.catalogEntry.version}`],
      cwd: options.workspace,
    });
    await options.run({ command: 'git', args: ['push', 'origin', branch], cwd: options.workspace });
    return { repository, branch, mode: 'direct' };
  }

  const publishBranch =
    `publish/${options.catalogEntry.id}-v${options.catalogEntry.version}`.replace(
      /[^A-Za-z0-9._/-]/gu,
      '-'
    );
  await options.run({
    command: 'git',
    args: ['checkout', '-b', publishBranch],
    cwd: options.workspace,
  });
  await options.run({ command: 'git', args: ['add', ...files], cwd: options.workspace });
  await options.run({
    command: 'git',
    args: ['commit', '-m', `Publish ${options.catalogEntry.id} ${options.catalogEntry.version}`],
    cwd: options.workspace,
  });
  await options.run({
    command: 'git',
    args: ['push', '--set-upstream', 'origin', publishBranch],
    cwd: options.workspace,
  });
  await options.run({
    command: 'gh',
    args: [
      'pr',
      'create',
      '--repo',
      repository,
      '--base',
      branch,
      '--head',
      publishBranch,
      '--title',
      `Publish ${options.catalogEntry.id} ${options.catalogEntry.version}`,
      '--body',
      proposal
        ? `Review ${entry.id} ${entry.version} and sign the marketplace index after verification.`
        : `Publish ${entry.id} ${entry.version}.`,
    ],
    cwd: options.workspace,
  });
  return { repository, branch: publishBranch, mode: 'pull-request' };
}

export function validateCatalog(value: unknown): MarketplaceCatalog {
  if (!value || typeof value !== 'object')
    throw new Error('PLUGIN_PUBLISH_CATALOG_INVALID: catalog must be an object');
  const catalog = value as Partial<MarketplaceCatalog>;
  if (
    catalog.schemaVersion !== '1.0' ||
    typeof catalog.marketplaceId !== 'string' ||
    typeof catalog.name !== 'string' ||
    !Array.isArray(catalog.plugins)
  ) {
    throw new Error('PLUGIN_PUBLISH_CATALOG_INVALID: catalog schema is invalid');
  }
  for (const plugin of catalog.plugins) {
    if (
      !plugin ||
      typeof plugin.id !== 'string' ||
      typeof plugin.name !== 'string' ||
      typeof plugin.version !== 'string' ||
      typeof plugin.repository !== 'string' ||
      !['branch', 'tag', 'commit'].includes(plugin.refType ?? '') ||
      typeof plugin.ref !== 'string' ||
      !/^[0-9a-f]{7,64}$/iu.test(plugin.resolvedCommit) ||
      !Array.isArray(plugin.permissions) ||
      !Array.isArray(plugin.capabilities)
    ) {
      throw new Error('PLUGIN_PUBLISH_CATALOG_INVALID: plugin entry is invalid');
    }
  }
  return catalog as MarketplaceCatalog;
}

export function plannedMarketplaceCommands(
  options: Pick<
    MarketplaceUpdateOptions,
    'catalogRepository' | 'catalogBranch' | 'catalogMode' | 'catalogEntry'
  >
): string[] {
  const repository = normalizeRepository(options.catalogRepository ?? DEFAULT_CATALOG_REPOSITORY);
  const branch = options.catalogBranch ?? 'main';
  const workspace = '<catalog-workspace>';
  const commitMessage = `Publish ${options.catalogEntry.id} ${options.catalogEntry.version}`;
  const commands = [
    displayCommand({
      command: 'gh',
      args: ['repo', 'clone', repository, workspace, '--', '--branch', branch, '--single-branch'],
    }),
  ];
  if (options.catalogMode === 'direct') {
    commands.push(
      displayCommand({
        command: 'gh',
        args: ['api', `repos/${repository}`, '--jq', '.permissions.push'],
      })
    );
    commands.push(
      displayCommand({ command: 'git', args: ['add', 'catalog.json'], cwd: workspace })
    );
    commands.push(
      displayCommand({ command: 'git', args: ['commit', '-m', commitMessage], cwd: workspace })
    );
    commands.push(
      displayCommand({ command: 'git', args: ['push', 'origin', branch], cwd: workspace })
    );
    return commands;
  }
  const publishBranch =
    `publish/${options.catalogEntry.id}-v${options.catalogEntry.version}`.replace(
      /[^A-Za-z0-9._/-]/gu,
      '-'
    );
  commands.push(
    displayCommand({ command: 'git', args: ['checkout', '-b', publishBranch], cwd: workspace })
  );
  commands.push(displayCommand({ command: 'git', args: ['add', 'catalog.json'], cwd: workspace }));
  commands.push(
    displayCommand({ command: 'git', args: ['commit', '-m', commitMessage], cwd: workspace })
  );
  commands.push(
    displayCommand({
      command: 'git',
      args: ['push', '--set-upstream', 'origin', publishBranch],
      cwd: workspace,
    })
  );
  commands.push(
    displayCommand({
      command: 'gh',
      args: [
        'pr',
        'create',
        '--repo',
        repository,
        '--base',
        branch,
        '--head',
        publishBranch,
        '--title',
        commitMessage,
        '--body',
        `${commitMessage}.`,
      ],
      cwd: workspace,
    })
  );
  return commands;
}

function normalizeRepository(value: string): string {
  const url = /^https:\/\/github\.com\/([^/]+)\/([^/#]+?)(?:\.git)?\/?$/iu.exec(value);
  const normalized = url ? `${url[1]}/${url[2]}` : value;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(normalized))
    throw new Error('PLUGIN_PUBLISH_CONFIG_INVALID: catalogRepository must be a GitHub repository');
  return normalized;
}
