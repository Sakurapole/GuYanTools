import type { MarketplacePluginSummary, PluginPermission } from './plugin_host';

export type MarketplaceChannel = 'stable' | 'beta' | 'nightly';
export type MarketplaceStrategy = 'manual' | 'startup' | 'patch';
export interface MarketplacePolicy {
  channel: MarketplaceChannel;
  strategy: MarketplaceStrategy;
  /** A lock pins both version and commit, even if the publisher retags the release. */
  locked?: { version: string; resolvedCommit: string };
}
export interface MarketplaceSourceOptions {
  /** User-configured HTTPS API root. Catalog data cannot enable submissions. */
  serviceUrl?: string;
  trustedKeySha256?: string;
}
export interface MarketplaceRelease extends MarketplacePluginSummary {
  channel: MarketplaceChannel;
  changelog?: string;
  screenshots?: string[];
  publishedAt?: string;
  pluginApiVersion?: string;
  uiApiVersion?: string;
  downgrade?: boolean;
  compatibility: 'compatible' | 'incompatible' | 'unknown';
}
export interface MarketplaceSelection {
  marketplaceId: string;
  pluginId: string;
  version: string;
  resolvedCommit: string;
  catalogSha256: string;
}
export interface MarketplaceInstallRequest extends MarketplaceSelection {
  approvedPermissions: PluginPermission[];
  confirmDowngrade?: boolean;
  /** Explicitly replace only the local registration displayed in the confirmation. */
  switchFrom?: { type: 'local' | 'zip'; version: string; updatedAt: string };
}
export interface MarketplaceFeedback extends MarketplaceSelection {
  kind: 'rating' | 'feedback' | 'error';
  rating?: number;
  message: string;
  /** Omit to save locally. Must exactly match the configured destination. */
  destination?: string;
}
export interface MarketplaceReceipt {
  kind: MarketplaceFeedback['kind'];
  version: string;
  at: string;
  rating?: number;
  message: string;
  destination?: string;
  receiptId?: string;
}
export interface MarketplaceListing {
  pluginId: string;
  releases: MarketplaceRelease[];
  policy: MarketplacePolicy;
  recommended?: string;
  updateAvailable: boolean;
  publisher?: string;
  rating?: { average: number; count: number };
  receipts: MarketplaceReceipt[];
}
export interface MarketplaceOverview {
  marketplaceId: string;
  source: string;
  ref: string;
  catalogSha256: string;
  refreshedAt: string;
  fromCache: boolean;
  signature: 'unsigned' | 'signed' | 'trusted' | 'key-mismatch';
  signerSha256?: string;
  options: MarketplaceSourceOptions;
  listings: MarketplaceListing[];
}

/** Trusted main window only, one input argument per method. */
export interface PluginMarketplaceManagementApi {
  getMarketplaceOverview(id: string): Promise<MarketplaceOverview>;
  checkMarketplaceUpdates(id: string): Promise<MarketplaceOverview>;
  configureMarketplaceSource(input: {
    marketplaceId: string;
    catalogSha256: string;
    options: MarketplaceSourceOptions;
  }): Promise<void>;
  setMarketplacePolicy(input: {
    marketplaceId: string;
    pluginId: string;
    catalogSha256: string;
    policy: MarketplacePolicy;
  }): Promise<void>;
  installMarketplaceRelease(input: MarketplaceInstallRequest): Promise<void>;
  getMarketplaceScreenshot(input: MarketplaceSelection & { index: number }): Promise<string>;
  submitMarketplaceFeedback(input: MarketplaceFeedback): Promise<MarketplaceReceipt>;
}
export const marketplaceManagementChannels = {
  getMarketplaceOverview: 'plugin-host:market-overview',
  checkMarketplaceUpdates: 'plugin-host:market-check',
  configureMarketplaceSource: 'plugin-host:market-configure',
  setMarketplacePolicy: 'plugin-host:market-policy',
  installMarketplaceRelease: 'plugin-host:market-install-release',
  getMarketplaceScreenshot: 'plugin-host:market-screenshot',
  submitMarketplaceFeedback: 'plugin-host:market-feedback',
} as const satisfies Record<keyof PluginMarketplaceManagementApi, string>;
