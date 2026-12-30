export const browserTriggers = [
  'action.page',
  'contextMenu.selection',
  'contextMenu.link',
  'downloads.created',
] as const;
export const browserModes = ['action', 'observe', 'takeover'] as const;
export type BrowserTrigger = (typeof browserTriggers)[number];
export type BrowserMode = (typeof browserModes)[number];
export type BrowserField =
  | 'pageUrl'
  | 'pageTitle'
  | 'selectionText'
  | 'linkUrl'
  | 'downloadUrl'
  | 'finalUrl'
  | 'filename'
  | 'mime'
  | 'totalBytes';

export interface BrowserContribution {
  id: string;
  title?: string;
  trigger: BrowserTrigger;
  mode: BrowserMode;
  commandId: string;
  fields: BrowserField[];
  sites?: string[];
}

export interface BrowserActionEntry extends BrowserContribution {
  bindingId: string;
  pluginId: string;
  pluginName: string;
}

export interface BrowserDirectory {
  version: number;
  actions: BrowserActionEntry[];
}

export type BrowserHandoffStatus =
  'prepared' | 'confirmed' | 'rejected' | 'expired' | 'recovery-required';
export interface BrowserHandoffRecord {
  id: string;
  pluginId: string;
  bindingId: string;
  status: BrowserHandoffStatus;
  createdAt: number;
  expiresAt: number;
  version: number;
  result?: unknown;
}
export interface BrowserShareRequest {
  requestId: string;
  pluginId: string;
  browserProfile?: string;
  fields: Array<'pageUrl' | 'pageTitle'>;
  expiresAt: number;
}
export type BrowserBridgeMessage =
  | { type: 'directory.get' }
  | { type: 'browser.action'; bindingId: string; context: Record<string, unknown> }
  | { type: 'page.requestShare'; request: BrowserShareRequest };

export interface BrowserPluginApi {
  requestShare(input: {
    fields: Array<'pageUrl' | 'pageTitle'>;
    browserProfile?: string;
    timeoutMs?: number;
  }): Promise<{ pageUrl?: string; pageTitle?: string }>;
  onHandoff(listener: (record: BrowserHandoffRecord) => void): () => void;
  transitionHandoff(
    id: string,
    status: 'confirmed' | 'rejected' | 'recovery-required',
    result?: unknown
  ): Promise<BrowserHandoffRecord>;
  getHandoff(id: string): Promise<BrowserHandoffRecord | undefined>;
}

export function createBrowserHandoff(
  pluginId: string,
  bindingId: string,
  ttlMs = 30_000
): BrowserHandoffRecord {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    pluginId,
    bindingId,
    status: 'prepared',
    createdAt: now,
    expiresAt: now + ttlMs,
    version: 1,
  };
}

const fields = new Set<BrowserField>([
  'pageUrl',
  'pageTitle',
  'selectionText',
  'linkUrl',
  'downloadUrl',
  'finalUrl',
  'filename',
  'mime',
  'totalBytes',
]);
const requiredPermission: Record<BrowserField, string> = {
  pageUrl: 'browser.page.read',
  pageTitle: 'browser.page.read',
  selectionText: 'browser.selection.read',
  linkUrl: 'browser.link.read',
  downloadUrl: 'browser.downloads.read',
  finalUrl: 'browser.downloads.read',
  filename: 'browser.downloads.read',
  mime: 'browser.downloads.read',
  totalBytes: 'browser.downloads.read',
};

export function browserContributionPermissions(entry: BrowserContribution): string[] {
  const permissions = entry.fields.map((field) => requiredPermission[field]);
  if (entry.mode === 'takeover') permissions.push('browser.downloads.takeover');
  return [...new Set(permissions)];
}

export function validateBrowserContributions(
  value: unknown,
  pluginId: string,
  permissions: readonly string[],
  commandIds: ReadonlySet<string>
): asserts value is BrowserContribution[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value))
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: browser must be an array');
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object')
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: browser entry');
    const entry = item as BrowserContribution;
    if (!entry.id || ids.has(entry.id) || !/^[\w-]+(?:\.[\w-]+)*$/.test(entry.id))
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: browser id');
    if (
      !entry.commandId ||
      !commandIds.has(entry.commandId) ||
      !entry.commandId.startsWith(pluginId + '.')
    )
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: browser command');
    if (
      !browserTriggers.includes(entry.trigger) ||
      !browserModes.includes(entry.mode) ||
      !Array.isArray(entry.fields) ||
      entry.fields.length === 0 ||
      !entry.fields.every((field) => fields.has(field))
    )
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: browser trigger, mode or fields');
    if (entry.mode === 'takeover' && entry.trigger !== 'downloads.created')
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: takeover requires downloads.created');
    if (entry.trigger === 'downloads.created' && !['observe', 'takeover'].includes(entry.mode))
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid download mode');
    if (
      entry.sites !== undefined &&
      (!Array.isArray(entry.sites) ||
        !entry.sites.every((site) => typeof site === 'string' && site.length > 0))
    )
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: browser sites');
    for (const field of entry.fields)
      if (!permissions.includes(requiredPermission[field]))
        throw new Error('PLUGIN_PERMISSION_INVALID: ' + requiredPermission[field]);
    if (entry.mode === 'takeover' && !permissions.includes('browser.downloads.takeover'))
      throw new Error('PLUGIN_PERMISSION_INVALID: browser.downloads.takeover');
    ids.add(entry.id);
  }
}
