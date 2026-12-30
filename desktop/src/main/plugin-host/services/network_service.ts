import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import type {
  NetworkRequest,
  NetworkResponse,
  PluginCredentialReference,
} from '@/contracts/plugin_media';
import { PluginApiError } from '../plugin_api_error';
import type { PluginQuotaService } from '../quota';

const BLOCKED_HEADERS = new Set(['cookie', 'set-cookie', 'proxy-authorization']);
type SecretReader = (pluginId: string, key: string) => Promise<string | null>;
type ResolvedAddress = { address: string; family: 4 | 6 };
type PinnedAddress = ResolvedAddress & { fallbackAddresses?: readonly ResolvedAddress[] };
type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>;
type NetworkFetcher = (
  input: RequestInfo | URL,
  init?: RequestInit,
  pinned?: PinnedAddress
) => Promise<Response>;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 10;
const blockedIpv4 = new BlockList();
const blockedIpv6 = new BlockList();
// Some Windows TUN clients assign synthetic addresses from the benchmarking subnet.
const syntheticV4 = new BlockList();
syntheticV4.addSubnet('198.18.0.0', 15, 'ipv4');
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blockedIpv4.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
] as const)
  blockedIpv6.addSubnet(address, prefix, 'ipv6');

const defaultResolver: HostResolver = async (hostname) =>
  dns.lookup(hostname, { all: true, verbatim: true }) as Promise<ResolvedAddress[]>;

function secureFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  pinned?: PinnedAddress
): Promise<Response> {
  const url = new URL(String(input));
  if (!pinned) throw new PluginApiError('NETWORK_FAILED', 'PLUGIN_NETWORK_DNS_UNRESOLVED');
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method: init.method,
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        signal: init.signal ?? undefined,
        agent: false,
        lookup: (_hostname, options, callback) => {
          const resolved = { address: pinned.address, family: pinned.family };
          if (options.all) {
            callback(null, [resolved, ...(pinned.fallbackAddresses ?? [])]);
            return;
          }
          callback(null, resolved.address, resolved.family);
        },
      },
      (incoming) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value !== undefined)
            headers.set(name, Array.isArray(value) ? value.join(', ') : value);
        }
        const status = incoming.statusCode ?? 502;
        const body =
          status === 204 || status === 304
            ? null
            : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>);
        resolve(new Response(body, { status, headers }));
      }
    );
    request.on('error', reject);
    request.end(typeof init.body === 'string' ? init.body : undefined);
  });
}

function assertCredentialOrigin(
  url: URL,
  credential: PluginCredentialReference,
  allowManagedLoopback = false
) {
  if (!credential.secretKey || !/^[a-zA-Z0-9._-]+$/.test(credential.secretKey)) {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_NETWORK_CREDENTIAL_INVALID');
  }
  if (credential.headerName && credential.headerName !== 'Cookie') {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_NETWORK_CREDENTIAL_INVALID');
  }
  const managedLoopback =
    allowManagedLoopback && url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (
    (!managedLoopback && url.protocol !== 'https:') ||
    !credential.allowedOrigins.includes(url.origin)
  ) {
    throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_NETWORK_CREDENTIAL_ORIGIN_DENIED');
  }
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  const family = isIP(host);
  return family === 4
    ? blockedIpv4.check(host, 'ipv4')
    : family === 6 && blockedIpv6.check(host, 'ipv6');
}

function matchesHostname(pattern: string, hostname: string): boolean {
  const p = pattern.toLowerCase().trim();
  const h = hostname.toLowerCase().trim();
  if (p === h) return true;
  if (p.startsWith('*.')) {
    const suffix = p.slice(2);
    return h === suffix || h.endsWith('.' + suffix);
  }
  return false;
}

function matchesIpPattern(address: string, pattern: string): boolean {
  const value = pattern.trim();
  const [base, prefixText] = value.split('/', 2);
  const family = isIP(base);
  const targetFamily = isIP(address);
  if (!family || family !== targetFamily) return false;
  const list = new BlockList();
  try {
    if (prefixText === undefined) list.addAddress(base, family === 4 ? 'ipv4' : 'ipv6');
    else {
      const prefix = Number(prefixText);
      const max = family === 4 ? 32 : 128;
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) return false;
      list.addSubnet(base, prefix, family === 4 ? 'ipv4' : 'ipv6');
    }
    return list.check(address, family === 4 ? 'ipv4' : 'ipv6');
  } catch {
    return false;
  }
}

export class NetworkService {
  private readonly fetcher: NetworkFetcher;
  private readonly resolveHost?: HostResolver;
  private readonly allowSyntheticTun: boolean;
  private readonly networkWhitelist: () => readonly string[];
  private readonly networkIpWhitelist: () => readonly string[];
  private readonly hasUnrestrictedNetworkAccess: (pluginId: string) => boolean;
  private readonly isSyntheticTunAllowed: (pluginId: string) => boolean;
  private readonly isLoopbackServiceAllowed: (pluginId: string, origin: string) => boolean;

  constructor(
    private readonly readSecret: SecretReader = async () => null,
    fetcher?: NetworkFetcher,
    private readonly quota?: PluginQuotaService,
    resolveHost?: HostResolver,
    options: {
      allowSyntheticTun?: boolean;
      networkWhitelist?: () => readonly string[];
      networkIpWhitelist?: () => readonly string[];
      hasUnrestrictedNetworkAccess?: (pluginId: string) => boolean;
      isSyntheticTunAllowed?: (pluginId: string) => boolean;
      isLoopbackServiceAllowed?: (pluginId: string, origin: string) => boolean;
    } = {}
  ) {
    this.fetcher = fetcher ?? secureFetch;
    this.resolveHost = resolveHost ?? (fetcher ? undefined : defaultResolver);
    this.allowSyntheticTun = options.allowSyntheticTun === true;
    this.networkWhitelist = options.networkWhitelist ?? (() => []);
    this.networkIpWhitelist = options.networkIpWhitelist ?? (() => []);
    this.hasUnrestrictedNetworkAccess = options.hasUnrestrictedNetworkAccess ?? (() => false);
    this.isSyntheticTunAllowed = options.isSyntheticTunAllowed ?? (() => false);
    this.isLoopbackServiceAllowed = options.isLoopbackServiceAllowed ?? (() => false);
  }

  async fetch(
    input: NetworkRequest,
    pluginId?: string,
    publicHttpsEndpoints?: readonly string[],
    signal?: AbortSignal
  ): Promise<NetworkResponse> {
    let url: URL;
    try {
      url = new URL(input.url);
    } catch {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_NETWORK_URL_INVALID');
    }
    const unrestricted = () =>
      !publicHttpsEndpoints && !!pluginId && this.hasUnrestrictedNetworkAccess(pluginId);
    this.assertUrl(url, unrestricted(), pluginId);
    // Only the compiled native catalog supplies this allowlist. A public
    // endpoint is read-only, has a fixed TLS authority/path and cannot redirect.
    if (
      publicHttpsEndpoints &&
      (url.protocol !== 'https:' ||
        url.port ||
        url.hash ||
        isIP(url.hostname) ||
        !publicHttpsEndpoints.includes(url.origin + url.pathname) ||
        (input.method ?? 'GET') !== 'GET' ||
        input.followRedirects ||
        input.credential ||
        input.body !== undefined ||
        Object.keys(input.headers ?? {}).some(
          (name) => !['accept', 'user-agent', 'referer'].includes(name.toLowerCase())
        ))
    ) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_NETWORK_ENDPOINT_DENIED');
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(input.headers ?? {})) {
      if (BLOCKED_HEADERS.has(name.toLowerCase())) {
        throw new PluginApiError('PERMISSION_DENIED', `PLUGIN_NETWORK_HEADER_DENIED: ${name}`);
      }
      headers.set(name, value);
    }
    if (input.credential) {
      if (!pluginId) {
        throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_NETWORK_CREDENTIAL_CONTEXT_MISSING');
      }
      assertCredentialOrigin(
        url,
        input.credential,
        this.isLoopbackServiceAllowed(pluginId, url.origin)
      );
      const value = await this.readSecret(pluginId, input.credential.secretKey);
      if (!value) {
        throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_NETWORK_CREDENTIAL_UNAVAILABLE');
      }
      headers.set(input.credential.headerName ?? 'Cookie', value);
    }

    const maxBytes = this.quota
      ? this.quota.clampNetworkResponseBytes(input.maxBytes)
      : Math.min(input.maxBytes ?? 8 * 1024 * 1024, 32 * 1024 * 1024);

    const acquiredSlot =
      pluginId && this.quota ? await this.quota.acquireNetworkSlot(pluginId) : null;
    if (acquiredSlot && !acquiredSlot.allowed) {
      throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_NETWORK_QUOTA');
    }

    const timeout = Math.min(Math.max(input.timeoutMs ?? 15_000, 100), 60_000);
    const controller = new AbortController();
    const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      let response: Response;
      let method = input.method ?? 'GET';
      let requestBody = input.body;
      let requestHeaders = headers;
      for (let redirects = 0; ; redirects += 1) {
        requestSignal.throwIfAborted();
        this.assertUrl(url, unrestricted(), pluginId);
        if (input.credential) {
          assertCredentialOrigin(
            url,
            input.credential,
            Boolean(pluginId && this.isLoopbackServiceAllowed(pluginId, url.origin))
          );
        }
        const pinned = await this.resolveAddress(
          url,
          !!publicHttpsEndpoints,
          unrestricted,
          pluginId
        );
        response = await this.fetcher(
          url,
          {
            method,
            headers: requestHeaders,
            body: requestBody,
            redirect: 'manual',
            signal: requestSignal,
          },
          pinned
        );
        if (!REDIRECT_STATUSES.has(response.status)) break;
        if (!input.followRedirects || redirects >= MAX_REDIRECTS) {
          await response.body?.cancel();
          throw new PluginApiError('NETWORK_FAILED', 'PLUGIN_NETWORK_REDIRECT_DENIED');
        }
        const location = response.headers.get('location');
        if (!location) break;
        await response.body?.cancel();
        const next = new URL(location, url);
        if (next.origin !== url.origin) {
          requestHeaders = new Headers(requestHeaders);
          requestHeaders.delete('authorization');
        }
        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) && method === 'POST')
        ) {
          method = 'GET';
          requestBody = undefined;
        }
        url = next;
      }
      const bytes = await this.readBounded(response, maxBytes);
      const responseType = input.responseType ?? 'text';
      let body: unknown = new TextDecoder().decode(bytes);
      if (responseType === 'bytes') body = Buffer.from(bytes).toString('base64');
      if (responseType === 'json') {
        try {
          body = JSON.parse(String(body));
        } catch {
          throw new PluginApiError('INVALID_INPUT', 'PLUGIN_NETWORK_JSON_INVALID');
        }
      }
      return {
        status: response.status,
        headers: Object.fromEntries(response.headers.entries()),
        body,
        finalUrl: response.url || url.toString(),
      };
    } finally {
      clearTimeout(timer);
      if (pluginId && this.quota) this.quota.releaseNetworkSlot(pluginId);
    }
  }

  private assertUrl(url: URL, unrestricted: boolean, pluginId = '') {
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_NETWORK_PROTOCOL_DENIED');
    }
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (
      !unrestricted &&
      isPrivateOrLocalHost(url.hostname) &&
      !(
        this.isLoopbackServiceAllowed(pluginId, url.origin) ||
        (isIP(literal) &&
          this.networkIpWhitelist().some((pattern) => matchesIpPattern(literal, pattern)))
      )
    ) {
      throw new PluginApiError('NETWORK_PRIVATE_DENIED', 'PLUGIN_NETWORK_PRIVATE_DENIED');
    }
  }

  async resolveSyntheticTunHostname(input: unknown): Promise<string | null> {
    if (!this.allowSyntheticTun || !this.resolveHost || typeof input !== 'string') return null;
    const hostname = input.toLowerCase().replace(/\.$/, '');
    if (
      hostname.length > 253 ||
      !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(hostname) ||
      isIP(hostname) ||
      isPrivateOrLocalHost(hostname)
    )
      return null;
    const addresses = await this.resolveHost(hostname);
    return this.approvedSyntheticAddress(hostname, addresses)?.address ?? null;
  }

  private approvedSyntheticAddress(
    hostname: string,
    addresses: readonly ResolvedAddress[],
    pluginId?: string
  ) {
    if (
      !this.allowSyntheticTun ||
      isIP(hostname) ||
      !addresses.length ||
      !addresses.every(({ address }) => isIP(address) === 4 && syntheticV4.check(address, 'ipv4'))
    )
      return undefined;
    if (pluginId && this.isSyntheticTunAllowed(pluginId)) return addresses[0];
    const addressRules = this.networkIpWhitelist();
    if (
      this.networkWhitelist().some((pattern) => matchesHostname(pattern, hostname)) ||
      addresses.every(({ address }) => addressRules.some((rule) => matchesIpPattern(address, rule)))
    )
      return addresses[0];
    return undefined;
  }

  private async resolveAddress(
    url: URL,
    fixedEndpoint: boolean,
    unrestricted: () => boolean,
    pluginId?: string
  ): Promise<PinnedAddress | undefined> {
    if (!this.resolveHost) return undefined;
    const literalFamily = isIP(url.hostname.replace(/^\[|\]$/g, ''));
    const addresses = literalFamily
      ? [{ address: url.hostname.replace(/^\[|\]$/g, ''), family: literalFamily as 4 | 6 }]
      : await this.resolveHost(url.hostname);
    // Recheck after DNS so a grant withdrawn while resolving cannot authorize the connection.
    const allowAllAddresses = unrestricted();
    this.assertUrl(url, allowAllAddresses, pluginId);
    const managedLoopback = this.isLoopbackServiceAllowed(pluginId ?? '', url.origin);
    if (
      fixedEndpoint &&
      addresses.length > 0 &&
      addresses.every(({ address }) => isIP(address) === 4 && syntheticV4.check(address, 'ipv4'))
    )
      return addresses[0];
    if (!fixedEndpoint && !allowAllAddresses) {
      const synthetic = this.approvedSyntheticAddress(url.hostname, addresses, pluginId);
      if (synthetic) return synthetic;
    }
    const ipRules = allowAllAddresses ? [] : this.networkIpWhitelist();
    const blockedAddress = addresses.find(
      ({ address, family }) =>
        isIP(address) !== family ||
        (!allowAllAddresses &&
          !managedLoopback &&
          isPrivateOrLocalHost(address) &&
          !ipRules.some((pattern) => matchesIpPattern(address, pattern)))
    );
    if (addresses.length === 0 || blockedAddress) {
      const detail = blockedAddress
        ? `${url.hostname} resolved to blocked address ${blockedAddress.address}`
        : `${url.hostname} did not resolve to a public address`;
      throw new PluginApiError(
        'NETWORK_PRIVATE_DENIED',
        `PLUGIN_NETWORK_PRIVATE_DENIED: ${detail}`,
        {
          hostname: url.hostname,
          address: blockedAddress?.address,
        }
      );
    }
    if (allowAllAddresses && addresses.length > 1) {
      return { ...addresses[0], fallbackAddresses: addresses.slice(1) };
    }
    return addresses[0];
  }

  private async readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel();
      throw new PluginApiError('NETWORK_RESPONSE_TOO_LARGE', 'PLUGIN_NETWORK_RESPONSE_TOO_LARGE');
    }
    if (!response.body) return new Uint8Array();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new PluginApiError(
            'NETWORK_RESPONSE_TOO_LARGE',
            'PLUGIN_NETWORK_RESPONSE_TOO_LARGE'
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }
}
