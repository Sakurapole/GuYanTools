import { randomUUID } from 'node:crypto';
import {
  satisfiesCapabilityVersion,
  validateCapabilityValue,
  type PluginCapabilityProviderSummary,
  type PluginCapabilityQuery,
  type PluginCapabilityRequest,
  type PluginCapabilityDependency,
  type PluginCapabilitySchema,
} from '@guyantools/plugin-sdk';
import {
  CapabilityRegistry,
  capabilityMatchesId,
  capabilityVersion,
  dependencyMatches,
  qualifiedCapabilityId,
} from './capability_registry';
import { CapabilityGrants, type CapabilityFiles } from './capability_grants';
import { PluginApiError } from './plugin_api_error';

export type CapabilityInvokeKind = string;
export type CapabilityInvokeInput = PluginCapabilityRequest;
export type ResolvedCapability = PluginCapabilityProviderSummary;
export interface CapabilityPrincipal {
  manifest: { id: string; dependencies?: readonly PluginCapabilityDependency[] };
  approvedPermissions: readonly string[];
  enabled: boolean;
  status?: string;
}
export interface CapabilityTrace {
  traceId: string;
  requestId: string;
  requesterPluginId: string;
  providerPluginId: string;
  qualifiedId: string;
  operation: string;
  version: string;
  phase: 'start' | 'success' | 'error';
  durationMs: number;
  code?: string;
}
export interface CapabilityInvokeOptions {
  /** Host-created correlation id for a multi-step operation. */
  traceId?: string;
  getPlugin?: (pluginId: string) => CapabilityPrincipal | null | undefined;
  acquire?: (providerPluginId: string, request: PluginCapabilityRequest) => Promise<() => void>;
  files?: CapabilityFiles;
  signal?: AbortSignal;
  trace?: (event: CapabilityTrace) => void;
}
type Handler = (input: CapabilityInvokeInput) => Promise<unknown>;
const denied = (message = 'PLUGIN_CAPABILITY_PERMISSION_DENIED') =>
  new PluginApiError('PERMISSION_DENIED', message);
function enabled(
  record: CapabilityPrincipal | null | undefined,
  id: string
): record is CapabilityPrincipal {
  return (
    !!record &&
    record.manifest.id === id &&
    record.enabled &&
    (record.status === undefined || record.status === 'enabled')
  );
}
function allowed(
  caller: CapabilityPrincipal,
  p: PluginCapabilityProviderSummary,
  operation: string
) {
  return (
    caller.manifest.id === p.pluginId ||
    caller.manifest.dependencies?.some(
      (d) => dependencyMatches(p, d) && (!d.operation || d.operation === operation)
    )
  );
}
function checkSchema(
  schema: PluginCapabilitySchema | undefined,
  value: unknown,
  side: 'INPUT' | 'OUTPUT',
  key: string
) {
  if (!schema) return;
  try {
    validateCapabilityValue(schema, value);
  } catch {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_CAPABILITY_' + side + '_INVALID: ' + key);
  }
}
// Keep cross-plugin payloads small and plain. Files must be declared explicitly in the input schema.
function checkTransfer(value: unknown, schema?: PluginCapabilitySchema) {
  if (value === undefined) return;
  let nodes = 0,
    bytes = 0;
  function visit(data: unknown, shape: PluginCapabilitySchema | undefined, depth: number) {
    if (++nodes > 20000 || depth > 24 || bytes > 1048576)
      throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_CAPABILITY_PAYLOAD_LIMIT');
    if (typeof data === 'string') bytes += Buffer.byteLength(data);
    else if (Array.isArray(data)) {
      if (data.length > 20000)
        throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_CAPABILITY_PAYLOAD_LIMIT');
      for (const item of data) visit(item, shape?.items, depth + 1);
    } else if (data && typeof data === 'object') {
      const proto = Object.getPrototypeOf(data);
      if (proto !== Object.prototype && proto !== null)
        throw denied('PLUGIN_CAPABILITY_PAYLOAD_INVALID');
      for (const [key, v] of Object.entries(data)) {
        if (
          ['__proto__', 'constructor', 'prototype', 'rootPath'].includes(key) ||
          (key === 'grantId' && shape?.type !== 'file')
        )
          throw denied('PLUGIN_CAPABILITY_GRANT_DENIED');
        bytes += Buffer.byteLength(key);
        visit(v, shape?.properties?.[key], depth + 1);
      }
    } else if (data !== null && typeof data !== 'boolean' && !Number.isFinite(data))
      throw denied('PLUGIN_CAPABILITY_PAYLOAD_INVALID');
  }
  visit(value, schema, 0);
  if (bytes > 1048576)
    throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_CAPABILITY_PAYLOAD_LIMIT');
}
export class CapabilityRouter extends CapabilityRegistry {
  private readonly invokeHandlers = new Map<string, Handler>();
  private readonly grants = new CapabilityGrants();
  private readonly pending = new Map<
    string,
    { caller: string; provider: string; controller: AbortController }
  >();
  override unregister(pluginId: string) {
    for (const [key, item] of this.providers)
      if (item.pluginId === pluginId) this.invokeHandlers.delete(key);
    for (const call of this.pending.values())
      if (call.caller === pluginId || call.provider === pluginId)
        call.controller.abort(
          new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_CAPABILITY_UNAVAILABLE: ' + pluginId)
        );
    super.unregister(pluginId);
  }
  findByHost(host: string): ResolvedCapability[] {
    const normalized = host.toLowerCase();
    return this.list().filter(
      (capability) =>
        capability.match?.hosts?.some((entry) => {
          const candidate = entry.toLowerCase();
          return normalized === candidate || normalized.endsWith(`.${candidate}`);
        }) ?? false
    );
  }

  findByMime(mimeType: string): ResolvedCapability[] {
    const normalized = mimeType.toLowerCase();
    return this.list().filter(
      (capability) =>
        capability.match?.mimeTypes?.some((entry) => entry.toLowerCase() === normalized) ?? false
    );
  }

  findByScheme(scheme: string): ResolvedCapability[] {
    const normalized = scheme.toLowerCase().replace(/:$/, '');
    return this.list().filter(
      (capability) =>
        capability.match?.schemes?.some((entry) => entry.toLowerCase() === normalized) ?? false
    );
  }

  findByUrl(rawUrl: string): ResolvedCapability[] {
    try {
      const url = new URL(rawUrl);
      const byHost = this.findByHost(url.hostname);
      if (byHost.length > 0) return byHost;
      return this.findByScheme(url.protocol.replace(/:$/, ''));
    } catch {
      return [];
    }
  }

  registerInvokeHandler(pluginId: string, capabilityId: string, handler: Handler) {
    const key = qualifiedCapabilityId(pluginId, capabilityId);
    if (this.providers.get(key)?.pluginId !== pluginId)
      throw denied('PLUGIN_CAPABILITY_NOT_DECLARED');
    this.invokeHandlers.set(key, handler);
  }
  discover(
    requester: CapabilityPrincipal,
    query: PluginCapabilityQuery = {}
  ): PluginCapabilityProviderSummary[] {
    if (!enabled(requester, requester.manifest.id)) return [];
    const canInvoke = requester.approvedPermissions.includes('commands.execute');
    return this.list().flatMap((p) => {
      if (
        (query.providerPluginId !== undefined && query.providerPluginId !== p.pluginId) ||
        (query.capabilityId !== undefined && !capabilityMatchesId(p, query.capabilityId))
      )
        return [];
      if (!canInvoke && p.pluginId !== requester.manifest.id) return [];
      const operations = p.operations.filter(
        (op) =>
          (query.operation === undefined || op === query.operation) &&
          allowed(requester, p, op) &&
          satisfiesCapabilityVersion(capabilityVersion(p, op), query.versionRange) &&
          (p.operationContracts?.[op]?.callerPermissions ?? []).every((permission) =>
            requester.approvedPermissions.includes(permission)
          )
      );
      if (!operations.length) return [];
      p.operations = operations;
      if (p.operationContracts)
        for (const key of Object.keys(p.operationContracts))
          if (!operations.includes(key)) delete p.operationContracts[key];
      return [p];
    });
  }
  readGrant(providerPluginId: string, handle: string, offset: number, length: number) {
    return this.grants.read(providerPluginId, handle, offset, length);
  }
  private select(caller: CapabilityPrincipal, input: PluginCapabilityRequest) {
    if (!input || typeof input !== 'object')
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_CAPABILITY_REQUEST_INVALID');
    const { capabilityId, operation, providerPluginId } = input;
    if (
      typeof capabilityId !== 'string' ||
      !capabilityId ||
      typeof operation !== 'string' ||
      !operation
    )
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_CAPABILITY_REQUEST_INVALID');
    if (
      (input.versionRange !== undefined && typeof input.versionRange !== 'string') ||
      (providerPluginId !== undefined &&
        (typeof providerPluginId !== 'string' || !providerPluginId))
    )
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_CAPABILITY_REQUEST_INVALID');
    const matches = this.discover(caller, input);
    const preferred = providerPluginId ?? this.getDefaultProvider(caller.manifest.id, capabilityId);
    const candidates =
      preferred !== undefined ? matches.filter((p) => p.pluginId === preferred) : matches;
    if (candidates.length > 1)
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_CAPABILITY_AMBIGUOUS: ' + capabilityId);
    if (!candidates.length) {
      const providers = this.list().filter(
        (p) => capabilityMatchesId(p, capabilityId) && (!preferred || p.pluginId === preferred)
      );
      if (!providers.length)
        throw new PluginApiError(
          'PLUGIN_NOT_FOUND',
          'PLUGIN_CAPABILITY_NOT_FOUND: ' + capabilityId
        );
      if (!providers.some((p) => p.operations.includes(operation)))
        throw new PluginApiError(
          'INVALID_INPUT',
          'PLUGIN_CAPABILITY_OPERATION_DENIED: ' + operation
        );
      if (!providers.some((p) => allowed(caller, p, operation)))
        throw denied('PLUGIN_CAPABILITY_DEPENDENCY_NOT_DECLARED');
      if (
        !providers.some((p) =>
          satisfiesCapabilityVersion(capabilityVersion(p, operation), input.versionRange)
        )
      )
        throw new PluginApiError('INCOMPATIBLE_HOST', 'PLUGIN_CAPABILITY_VERSION_MISMATCH');
      throw denied();
    }
    return this.providers.get(candidates[0].qualifiedId)!;
  }

  private checkCycle(caller: string, provider: string) {
    if (caller === provider) return;
    const stack = [provider],
      seen = new Set<string>();
    while (stack.length) {
      const id = stack.pop()!;
      if (id === caller)
        throw new PluginApiError(
          'INVALID_INPUT',
          'PLUGIN_CAPABILITY_CYCLE: ' + caller + ' -> ' + provider
        );
      if (seen.has(id)) continue;
      seen.add(id);
      for (const call of this.pending.values()) if (call.caller === id) stack.push(call.provider);
    }
  }

  async invoke(pluginId: string, input: CapabilityInvokeInput): Promise<unknown> {
    const key = qualifiedCapabilityId(pluginId, input.capabilityId);
    const provider = this.providers.get(key) ?? this.providers.get(input.capabilityId);
    if (!provider)
      throw new PluginApiError('PLUGIN_NOT_FOUND', 'PLUGIN_CAPABILITY_NOT_FOUND: ' + key);
    if (provider.pluginId !== pluginId)
      throw new PluginApiError('OWNER_MISMATCH', 'PLUGIN_CAPABILITY_OWNER_MISMATCH');
    return this.invokeFor(
      { manifest: { id: pluginId }, enabled: true, approvedPermissions: ['commands.execute'] },
      { ...input, providerPluginId: pluginId }
    );
  }

  async invokeFor(
    requester: CapabilityPrincipal,
    request: PluginCapabilityRequest,
    options: CapabilityInvokeOptions = {}
  ): Promise<unknown> {
    const caller = requester.manifest.id;
    const lookup = (id: string) =>
      options.getPlugin ? options.getPlugin(id) : id === caller ? requester : undefined;
    const current = lookup(caller);
    if (!enabled(current, caller) || !current.approvedPermissions.includes('commands.execute'))
      throw denied();
    const target = this.select(current, request);
    const { pluginId: provider, qualifiedId } = target;
    const { operation } = request;
    const contract = target.operationContracts?.[operation];
    const key = qualifiedId + '.' + operation;
    const requestId = randomUUID();
    const traceId =
      options.traceId && /^[a-f0-9-]{36}$/i.test(options.traceId) ? options.traceId : requestId;
    const controller = new AbortController();
    const { signal } = controller;
    const cleanup: Array<() => void> = [];
    const start = Date.now();
    const trace = (phase: CapabilityTrace['phase'], code?: string) => {
      try {
        options.trace?.({
          traceId,
          requestId,
          requesterPluginId: caller,
          providerPluginId: provider,
          qualifiedId,
          operation,
          version: capabilityVersion(target, operation),
          phase,
          durationMs: Date.now() - start,
          code,
        });
      } catch {
        /* Diagnostics must not affect the operation. */
      }
    };
    const authorize = (file = false) => {
      signal.throwIfAborted();
      const a = lookup(caller),
        b = lookup(provider);
      if (
        !enabled(a, caller) ||
        !enabled(b, provider) ||
        this.providers.get(qualifiedId) !== target
      )
        throw new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_CAPABILITY_UNAVAILABLE: ' + key);
      if (
        !allowed(a, target, operation) ||
        !['commands.execute', ...(contract?.callerPermissions ?? [])].every((p) =>
          a.approvedPermissions.includes(p)
        ) ||
        !(contract?.providerPermissions ?? []).every((p) => b.approvedPermissions.includes(p)) ||
        (file &&
          (!a.approvedPermissions.includes('files.read') ||
            !b.approvedPermissions.includes('files.read')))
      )
        throw denied();
    };
    this.checkCycle(caller, provider);
    this.pending.set(requestId, { caller, provider, controller });
    const abort = () =>
      controller.abort(new PluginApiError('JOB_CANCELLED', 'PLUGIN_CAPABILITY_CANCELLED: ' + key));
    const timer = setTimeout(
      () =>
        controller.abort(new PluginApiError('TOOL_FAILED', 'PLUGIN_CAPABILITY_TIMEOUT: ' + key)),
      contract?.timeoutMs ?? 10000
    );
    options.signal?.addEventListener('abort', abort, { once: true });
    const run = async () => {
      authorize();
      if (caller !== provider) checkTransfer(request.payload, contract?.inputSchema);
      checkSchema(contract?.inputSchema, request.payload, 'INPUT', key);
      let payload = structuredClone(request.payload);
      if (options.acquire) {
        const release = await options.acquire(provider, { capabilityId: target.id, operation });
        if (signal.aborted) {
          release();
          signal.throwIfAborted();
        }
        cleanup.push(release);
        authorize();
      }
      if (contract?.inputSchema && caller !== provider)
        payload = await this.grants.handoff(
          contract.inputSchema,
          payload,
          caller,
          provider,
          options.files,
          () => authorize(true),
          cleanup
        );
      authorize();
      const handler = this.invokeHandlers.get(qualifiedId);
      if (!handler)
        throw new PluginApiError('INTERNAL', 'PLUGIN_CAPABILITY_HANDLER_MISSING: ' + key);
      const result = await Promise.resolve()
        .then(() => {
          authorize();
          return handler({ capabilityId: qualifiedId, operation, payload });
        })
        .catch((error) => {
          authorize();
          if (
            caller === provider ||
            (error instanceof PluginApiError &&
              (error.message.startsWith('PLUGIN_CAPABILITY_CYCLE:') || ['FILE_NOT_GRANTED','PERMISSION_DENIED','INVALID_INPUT','QUOTA_EXCEEDED'].includes(error.code)))
          )
            throw error;
          throw new PluginApiError('TOOL_FAILED', 'PLUGIN_CAPABILITY_FAILED: ' + key);
        });
      authorize();
      if (caller !== provider) checkTransfer(result);
      checkSchema(contract?.outputSchema, result, 'OUTPUT', key);
      return structuredClone(result);
    };
    try {
      trace('start');
      if (options.signal?.aborted) abort();
      signal.throwIfAborted();
      const result = await new Promise<unknown>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        run().then(resolve, reject);
      });
      authorize();
      trace('success');
      return result;
    } catch (error) {
      const failure =
        error instanceof PluginApiError
          ? error
          : new PluginApiError('TOOL_FAILED', 'PLUGIN_CAPABILITY_FAILED: ' + key);
      trace('error', failure.code);
      throw failure;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      this.pending.delete(requestId);
      for (const release of cleanup.reverse()) release();
    }
  }
}
