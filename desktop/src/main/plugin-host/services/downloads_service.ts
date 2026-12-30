import path from 'node:path';
import crypto from 'node:crypto';
import { emitPluginDomainEvent } from '../domain_events';
import { NetworkService } from './network_service';
import { FileGrantService } from './file_grant_service';

type DownloadSource = {
  url: string;
  grantId: string;
  fileName: string;
  headers?: Record<string, string>;
  expectedBytes?: number;
  sha256?: string;
  resumeFrom?: number;
  rateLimitBytesPerSecond?: number;
};
type Sleep = (milliseconds: number) => Promise<void>;
type NetworkClient = Pick<NetworkService, 'fetch'>;

const DOWNLOAD_HEADER_ALLOWLIST = new Set(['accept', 'accept-language', 'referer', 'user-agent']);

const defaultSleep: Sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export class DownloadsService {
  constructor(
    private readonly network: NetworkClient,
    private readonly grants: FileGrantService,
    private readonly sleep: Sleep = defaultSleep
  ) {}

  private async downloadOne(
    pluginId: string,
    source: DownloadSource,
    signal?: AbortSignal,
    rateLimitBytesPerSecond?: number
  ) {
    if (signal?.aborted) throw new Error('PLUGIN_DOWNLOAD_CANCELLED');
    let url: URL;
    try {
      url = new URL(source.url);
    } catch {
      throw new Error('PLUGIN_DOWNLOAD_URL_INVALID');
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('PLUGIN_DOWNLOAD_URL_INVALID');
    const fileName = path.basename(source.fileName);
    if (!fileName || fileName === '.' || fileName === '..')
      throw new Error('PLUGIN_DOWNLOAD_FILENAME_INVALID');
    const invalidHeader = Object.keys(source.headers ?? {}).find(
      (name) => !DOWNLOAD_HEADER_ALLOWLIST.has(name.toLowerCase())
    );
    if (invalidHeader) throw new Error(`PLUGIN_DOWNLOAD_HEADER_DENIED: ${invalidHeader}`);
    const resumeFrom = Math.max(0, source.resumeFrom ?? 0);
    const response = await this.network.fetch(
      {
        url: source.url,
        headers: {
          ...source.headers,
          ...(resumeFrom > 0 ? { Range: `bytes=${resumeFrom}-` } : {}),
        },
        responseType: 'bytes',
        followRedirects: true,
        maxBytes: 512 * 1024 * 1024,
      },
      pluginId
    );
    if (signal?.aborted) throw new Error('PLUGIN_DOWNLOAD_CANCELLED');
    if (response.status < 200 || response.status >= 300) {
      const host = new URL(response.finalUrl || source.url).hostname;
      throw new Error(`PLUGIN_DOWNLOAD_HTTP_ERROR: ${response.status} from ${host}`);
    }
    const bytes = Buffer.from(String(response.body), 'base64');
    if (rateLimitBytesPerSecond && rateLimitBytesPerSecond > 0) {
      await this.sleep(Math.ceil((bytes.byteLength / rateLimitBytesPerSecond) * 1000));
    }
    const resumed = resumeFrom > 0 && response.status === 206;
    let complete = bytes;
    if (resumed) {
      const prefix = await this.grants.read(pluginId, source.grantId, fileName);
      complete = Buffer.concat([prefix, bytes]);
    }
    if (source.expectedBytes !== undefined && source.expectedBytes !== complete.byteLength)
      throw new Error('PLUGIN_DOWNLOAD_SIZE_MISMATCH');
    if (
      source.sha256 &&
      crypto.createHash('sha256').update(complete).digest('hex') !== source.sha256.toLowerCase()
    )
      throw new Error('PLUGIN_DOWNLOAD_HASH_MISMATCH');
    return resumed
      ? this.grants.append(pluginId, source.grantId, fileName, bytes)
      : this.grants.write(pluginId, source.grantId, fileName, bytes);
  }

  private async downloadWithRetries(
    pluginId: string,
    source: DownloadSource,
    maxRetries: number,
    signal?: AbortSignal,
    rateLimit?: number
  ) {
    const downloadId = crypto.randomUUID();
    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await this.downloadOne(
          pluginId,
          source,
          signal,
          source.rateLimitBytesPerSecond ?? rateLimit
        );
        emitPluginDomainEvent({ name: 'downloads.completed', pluginId, data: { downloadId } });
        return result;
      } catch (error) {
        if (!signal?.aborted && attempt < maxRetries) continue;
        emitPluginDomainEvent({ name: 'downloads.failed', pluginId, data: { downloadId } });
        throw error;
      }
    }
  }

  async download(pluginId: string, source: DownloadSource, options: { signal?: AbortSignal } = {}) {
    return this.downloadWithRetries(pluginId, source, 0, options.signal);
  }

  async downloadMany(
    pluginId: string,
    sources: DownloadSource[],
    options: {
      maxRetries?: number;
      signal?: AbortSignal;
      rateLimitBytesPerSecond?: number;
      onProgress?: (completed: number, total: number) => void;
    } = {}
  ) {
    const results: string[] = [];
    const total = sources.length;
    for (let index = 0; index < sources.length; index += 1) {
      const source = sources[index];
      results.push(
        await this.downloadWithRetries(
          pluginId,
          source,
          options.maxRetries ?? 2,
          options.signal,
          options.rateLimitBytesPerSecond
        )
      );
      options.onProgress?.(index + 1, total);
    }
    return results;
  }
}
