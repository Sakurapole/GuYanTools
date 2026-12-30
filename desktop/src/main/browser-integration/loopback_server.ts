import http from 'node:http';
import { browserContributionPermissions } from '@guyantools/plugin-sdk';
import type { BrowserHandoffStatus } from '@guyantools/plugin-sdk';
import type { PluginHost } from '../plugin-host';
import {
  getBrowserIntegrationService,
  type BrowserHandoffState,
  type BrowserIntegrationService,
} from './service';

export const BROWSER_LOOPBACK_HOST = '127.0.0.1';
export const BROWSER_LOOPBACK_PORT = 32145;
export const BROWSER_LOOPBACK_PROTOCOL_VERSION = 1;
const MAX_BODY_BYTES = 1024 * 1024;
const SESSION_ORIGIN_PATTERN = /^chrome-extension:\/\/[a-p]{32}$/;
const HANDOFF_STATUSES = new Set([
  'confirmed',
  'original-complete',
  'recovery-required',
  'browser-fallback',
]);

export interface BrowserIntegrationEndpoint {
  host: typeof BROWSER_LOOPBACK_HOST;
  port: number;
  origin: string;
}

type BrowserRequest = {
  type?: unknown;
  origin?: unknown;
  nonce?: unknown;
  protocolVersion?: unknown;
  sessionToken?: unknown;
  requestId?: unknown;
  bindingId?: unknown;
  context?: unknown;
  result?: unknown;
  status?: unknown;
  taskId?: unknown;
  browserProfile?: unknown;
};

export function isBrowserExtensionOrigin(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ORIGIN_PATTERN.test(value);
}

export function createBrowserIntegrationEndpoint(
  port = BROWSER_LOOPBACK_PORT
): BrowserIntegrationEndpoint {
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error('BROWSER_LOOPBACK_PORT_INVALID');
  return {
    host: BROWSER_LOOPBACK_HOST,
    port,
    origin: `http://${BROWSER_LOOPBACK_HOST}:${port}`,
  };
}

export class BrowserIntegrationServer {
  private server?: http.Server;
  private initialized = false;
  private readonly integration: BrowserIntegrationService;
  private readonly endpoint: BrowserIntegrationEndpoint;

  constructor(
    private readonly host: Pick<
      PluginHost,
      | 'listBrowserDirectory'
      | 'executeBrowserAction'
      | 'notifyBrowserHandoff'
      | 'getCurrentWorkspace'
    >,
    port = BROWSER_LOOPBACK_PORT,
    integration = getBrowserIntegrationService()
  ) {
    this.endpoint = createBrowserIntegrationEndpoint(port);
    this.integration = integration;
  }

  descriptor(): BrowserIntegrationEndpoint {
    return this.endpoint;
  }

  isRunning() {
    return this.server !== undefined;
  }

  /** Returns undefined if another process owns the extension's fixed endpoint. */
  async start(): Promise<BrowserIntegrationEndpoint | undefined> {
    if (this.server) return this.descriptor();
    if (!this.initialized) {
      await this.integration.initialize();
      this.initialized = true;
    }
    const server = http.createServer((request, response) => {
      void this.handle(request, response);
    });
    this.server = server;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
        server.listen(this.endpoint.port, this.endpoint.host);
      });
    } catch (error) {
      this.server = undefined;
      server.close();
      // The extension only connects to its configured port. Leave the existing listener alone.
      if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') return undefined;
      throw error;
    }
    return this.descriptor();
  }

  async dispose() {
    const server = this.server;
    this.server = undefined;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const requestOrigin = request.headers.origin;
    if (!isBrowserExtensionOrigin(requestOrigin)) {
      this.writeJson(response, 403, { ok: false, error: 'BROWSER_ORIGIN_DENIED' });
      return;
    }
    response.setHeader('access-control-allow-origin', requestOrigin);
    response.setHeader('vary', 'Origin');
    response.setHeader('access-control-allow-headers', 'content-type');
    response.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method !== 'POST') {
      this.writeJson(response, 405, { ok: false, error: 'BROWSER_METHOD_NOT_ALLOWED' });
      return;
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
      this.writeJson(response, 415, { ok: false, error: 'BROWSER_CONTENT_TYPE_REQUIRED' });
      return;
    }

    try {
      const body = await readJsonBody(request);
      const result = await this.dispatch(body, requestOrigin);
      this.writeJson(response, 200, result);
    } catch (error) {
      this.writeJson(response, 200, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private writeJson(response: http.ServerResponse, status: number, value: unknown) {
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(value));
  }

  private async dispatch(value: unknown, requestOrigin?: string) {
    const request = validateRequest(value);
    if (request.type === 'hello') {
      if (requestOrigin && requestOrigin !== request.origin)
        throw new Error('BROWSER_ORIGIN_MISMATCH');
      return {
        ok: true,
        type: 'hello',
        ...this.integration.hello(request.origin, request.nonce),
      };
    }

    if (request.type === 'pairing.approve') {
      if (!requestOrigin) throw new Error('BROWSER_ORIGIN_REQUIRED');
      const workspace = await this.host.getCurrentWorkspace();
      await this.integration.approve(
        request.requestId,
        workspace.workspaceKey,
        request.browserProfile
      );
      return {
        ok: true,
        type: 'pairing.approve',
        ...this.integration.hello(requestOrigin, crypto.randomUUID()),
      };
    }

    const session = this.integration.session(request.sessionToken);
    if (requestOrigin && requestOrigin !== session.key.extensionOrigin)
      throw new Error('BROWSER_ORIGIN_MISMATCH');

    if (request.type === 'pairing.revoke') {
      await this.integration.revoke(session.key);
      return {
        ok: true,
        type: 'pairing.revoke',
        ...this.integration.hello(session.key.extensionOrigin, crypto.randomUUID()),
      };
    }

    if (request.type === 'browser.poll')
      return { ok: true, requests: this.integration.pendingShares(session.key) };
    if (request.type === 'browser.result') {
      return {
        ok: true,
        result: this.integration.resolveShare(session.key, request.requestId, request.result),
      };
    }
    if (request.type === 'handoff.status') {
      const handoff = this.integration.transitionHandoff(
        request.requestId,
        session.key,
        request.status,
        request.taskId
      );
      this.host.notifyBrowserHandoff(toPluginHandoffRecord(request.requestId, handoff));
      return {
        ok: true,
        handoff,
      };
    }
    if (request.type === 'browser.requestShare')
      throw new Error('REQUEST_MUST_ORIGINATE_FROM_PLUGIN_RUNTIME');

    const directory = this.host.listBrowserDirectory();
    await this.integration.ensureActionGrants(session.key, directory.actions);
    const granted = directory.actions.filter((action) => {
      try {
        this.integration.requireGrant(
          session.key,
          action.pluginId,
          action.bindingId,
          browserContributionPermissions(action)
        );
        return true;
      } catch {
        return false;
      }
    });
    if (request.type === 'directory.get')
      return { ok: true, version: directory.version, actions: granted };

    const action = granted.find((entry) => entry.bindingId === request.bindingId);
    if (!action) throw new Error('BROWSER_GRANT_REQUIRED');
    const context = request.context;
    if (Object.keys(context).some((field) => !action.fields.includes(field as never)))
      throw new Error('BROWSER_CONTEXT_FIELD_DENIED');

    const result = await this.host.executeBrowserAction(request.bindingId, context);
    if (request.requestId && action.trigger === 'downloads.created' && action.mode === 'takeover') {
      const taskId = extractTaskId(result);
      if (taskId)
        this.integration.bindHandoff(
          request.requestId,
          session.key,
          action.pluginId,
          request.bindingId,
          taskId
        );
    }
    return { ok: true, result };
  }
}

function toPluginHandoffRecord(requestId: string, handoff: BrowserHandoffState) {
  const status: BrowserHandoffStatus =
    handoff.status === 'confirmed'
      ? 'confirmed'
      : handoff.status === 'recovery-required'
        ? 'recovery-required'
        : 'rejected';
  return {
    id: requestId,
    pluginId: handoff.pluginId,
    bindingId: handoff.bindingId,
    status,
    createdAt: handoff.createdAt,
    expiresAt: handoff.expiresAt,
    version: handoff.version,
    result: handoff.taskId ? { id: handoff.taskId } : undefined,
  };
}

function validateRequest(value: unknown):
  | { type: 'hello'; origin: string; nonce: string }
  | { type: 'pairing.approve'; requestId: string; browserProfile: string }
  | { type: 'pairing.revoke'; sessionToken: string }
  | { type: 'directory.get'; sessionToken: string }
  | { type: 'browser.poll'; sessionToken: string }
  | {
      type: 'browser.result';
      sessionToken: string;
      requestId: string;
      result: Record<string, unknown>;
    }
  | { type: 'browser.requestShare'; sessionToken: string; fields: string[] }
  | {
      type: 'handoff.status';
      sessionToken: string;
      requestId: string;
      status: string;
      taskId?: string;
    }
  | {
      type: 'browser.action';
      sessionToken: string;
      requestId?: string;
      bindingId: string;
      context: Record<string, unknown>;
    } {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('BROWSER_LOOPBACK_INVALID_MESSAGE');
  const request = value as BrowserRequest;
  if (typeof request.type !== 'string') throw new Error('BROWSER_LOOPBACK_INVALID_MESSAGE');
  if (request.type === 'hello') {
    if (
      !isBrowserExtensionOrigin(request.origin) ||
      typeof request.nonce !== 'string' ||
      !request.nonce
    )
      throw new Error('BROWSER_LOOPBACK_INVALID_HELLO');
    if (request.protocolVersion !== BROWSER_LOOPBACK_PROTOCOL_VERSION)
      throw new Error('BROWSER_LOOPBACK_PROTOCOL_UNSUPPORTED');
    return { type: 'hello', origin: request.origin, nonce: request.nonce };
  }

  if (request.type === 'pairing.approve') {
    return {
      type: request.type,
      requestId: requireString(request.requestId),
      browserProfile:
        request.browserProfile === undefined ? 'Default' : requireString(request.browserProfile),
    };
  }

  const sessionToken = requireString(request.sessionToken, 'PAIRING_REQUIRED');
  if (request.type === 'pairing.revoke') return { type: request.type, sessionToken };
  if (request.type === 'directory.get' || request.type === 'browser.poll')
    return { type: request.type, sessionToken };
  if (request.type === 'browser.requestShare') {
    const rawFields = (value as { fields?: unknown }).fields;
    if (
      !Array.isArray(rawFields) ||
      rawFields.length === 0 ||
      !rawFields.every((field) => field === 'pageUrl' || field === 'pageTitle')
    )
      throw new Error('BROWSER_LOOPBACK_INVALID_MESSAGE');
    return { type: request.type, sessionToken, fields: rawFields };
  }
  if (request.type === 'browser.result') {
    if (!request.result || typeof request.result !== 'object' || Array.isArray(request.result))
      throw new Error('BROWSER_LOOPBACK_INVALID_MESSAGE');
    return {
      type: request.type,
      sessionToken,
      requestId: requireString(request.requestId),
      result: request.result as Record<string, unknown>,
    };
  }
  if (request.type === 'handoff.status') {
    const status = requireString(request.status);
    if (!HANDOFF_STATUSES.has(status)) throw new Error('BROWSER_HANDOFF_STATUS_INVALID');
    return {
      type: request.type,
      sessionToken,
      requestId: requireString(request.requestId),
      status,
      taskId: request.taskId === undefined ? undefined : requireString(request.taskId),
    };
  }
  if (request.type === 'browser.action') {
    if (!request.context || typeof request.context !== 'object' || Array.isArray(request.context))
      throw new Error('BROWSER_LOOPBACK_INVALID_MESSAGE');
    return {
      type: request.type,
      sessionToken,
      requestId: request.requestId === undefined ? undefined : requireString(request.requestId),
      bindingId: requireString(request.bindingId),
      context: request.context as Record<string, unknown>,
    };
  }
  throw new Error('BROWSER_LOOPBACK_UNSUPPORTED_MESSAGE');
}

function requireString(value: unknown, error = 'BROWSER_LOOPBACK_INVALID_MESSAGE'): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) throw new Error(error);
  return value;
}

function extractTaskId(value: unknown): string | undefined {
  const payload =
    value && typeof value === 'object' && 'result' in value
      ? (value as { result?: unknown }).result
      : value;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const object = payload as { id?: unknown; taskId?: unknown };
  const candidate = object.id ?? object.taskId;
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined;
}

function readJsonBody(request: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('BROWSER_LOOPBACK_MESSAGE_TOO_LARGE'));
        request.destroy();
        return;
      }
      chunks.push(buffer);
    });
    request.on('error', reject);
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('BROWSER_LOOPBACK_INVALID_JSON'));
      }
    });
  });
}
