export interface PublishConfig {
  repository: string;
  marketplace: string;
  catalogMode: 'pull-request' | 'direct';
  releaseAsset: boolean;
  allowDirectPublish?: boolean;
  rootPath?: string;
  catalogRepository?: string;
  catalogBranch?: string;
}

export interface MarketplaceCatalogEntry {
  id: string;
  name: string;
  version: string;
  description?: string;
  repository: string;
  ref: string;
  refType: 'tag';
  resolvedCommit: string;
  manifestPath?: string;
  packageUrl?: string;
  packageSha256?: string;
  manifestSha256?: string;
  signature?: { algorithm: 'ed25519'; publicKey: string; signature: string; signedAt: string };
  platforms?: string[];
  releases?: MarketplaceCatalogEntry[];
  hostVersionRange?: string;
  runtime?: 'worker' | 'native-ui';
  pluginApiVersion?: string;
  uiApiVersion?: string;
  trustLevel?: 'sandboxed' | 'trusted';
  nativeUi?: unknown;
  workerRuntime?: 'pooled';
  executionApiVersion?: 1;
  permissions: string[];
  capabilities: unknown[];
}

export interface CommandSpec {
  command: string;
  args: string[];
  cwd?: string;
  gitIndexFile?: string;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
}

export interface CommandExecutor {
  run(command: CommandSpec): Promise<CommandResult>;
}

export interface PackedPlugin {
  archive: string;
  sha256: string;
  manifestSha256?: string;
  signature?: MarketplaceCatalogEntry['signature'];
}

export interface MarketplacePublishResult {
  repository: string;
  branch: string;
  mode: 'pull-request' | 'direct';
}

export interface PublishResult {
  tag: string;
  releaseAssetPath: string;
  sha256: string;
  catalogEntry: MarketplaceCatalogEntry;
  commands: string[];
  marketplace?: MarketplacePublishResult;
}
