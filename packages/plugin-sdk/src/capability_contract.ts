export interface PluginCapabilitySchema {
  type: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean' | 'null' | 'file';
  properties?: Record<string, PluginCapabilitySchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: PluginCapabilitySchema;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  enum?: Array<string | number | boolean>;
}
export interface PluginCapabilityOperation {
  automation?: boolean;
  writes?: boolean;
  idempotent?: boolean;
  version?: string;
  inputSchema?: PluginCapabilitySchema;
  outputSchema?: PluginCapabilitySchema;
  timeoutMs?: number;
  callerPermissions?: string[];
  providerPermissions?: string[];
}
export interface PluginCapabilityDeclaration {
  id: string;
  kind: string;
  operations: string[];
  version?: string;
  operationContracts?: Record<string, PluginCapabilityOperation>;
  match?: { hosts?: string[]; schemes?: string[]; mimeTypes?: string[] };
}
export interface PluginCapabilityDependency {
  capability: string;
  optional?: boolean;
  operation?: string;
  providerPluginId?: string;
  versionRange?: string;
}
export interface PluginCapabilityQuery {
  capabilityId?: string;
  operation?: string;
  providerPluginId?: string;
  versionRange?: string;
}
export interface PluginCapabilityRequest extends PluginCapabilityQuery {
  capabilityId: string;
  operation: string;
  payload?: unknown;
}
export interface PluginCapabilityProviderSummary extends PluginCapabilityDeclaration {
  pluginId: string;
  qualifiedId: string;
}
export interface PluginCapabilityFileInput {
  grantId: string;
  targetPath: string;
}
export interface PluginCapabilityFileHandle {
  handle: string;
  size: number;
}
export interface PluginCapabilityAvailability {
  pluginId: string;
  qualifiedId: string;
  available: boolean;
}

const identifier = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*$/i;
const name = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 200 && identifier.test(s);
const plain = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(x));
const safeKey = (s: string) =>
  s.length > 0 && s.length <= 200 && !['prototype', 'constructor', '__proto__'].includes(s);
function strings(x: unknown, test: (s: string) => boolean): x is string[] {
  return (
    Array.isArray(x) &&
    x.every((s) => typeof s === 'string' && test(s)) &&
    new Set(x).size === x.length
  );
}

// Stable release versions. Ranges accept alternatives, intersections and trailing wildcards.
function version(s: unknown): number[] | undefined {
  if (typeof s !== 'string' || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(s)) return;
  const parts = s.split('.').map(Number);
  return parts.every(Number.isSafeInteger) ? parts : undefined;
}
function compileRange(range: unknown) {
  if (typeof range !== 'string' || !range.trim() || range.length > 256) return;
  const alternatives: Array<Array<(v: number[]) => boolean>> = [];
  for (const clause of range.split('||')) {
    const predicates: Array<(v: number[]) => boolean> = [];
    for (const token of clause.trim().split(/\s+/)) {
      const match =
        /^(>=|<=|>|<|=|\^|~)?((?:0|[1-9]\d*|[xX*])(?:\.(?:0|[1-9]\d*|[xX*])){0,2})$/.exec(token);
      if (!match) return;
      const [, op, body] = match;
      const parts = body.split('.').map(Number);
      const wildcard = parts.findIndex(Number.isNaN);
      if (wildcard >= 0 && (op || parts.slice(wildcard).some((n) => !Number.isNaN(n)))) return;
      const length = wildcard < 0 ? parts.length : wildcard;
      const target = parts.slice(0, length);
      if (!target.every(Number.isSafeInteger)) return;
      const [major, minor, patch] = target;
      predicates.push((v) => {
        const delta = v[0] - (major ?? 0) || v[1] - (minor ?? 0) || v[2] - (patch ?? 0);
        switch (op) {
          case '>':
            return delta > 0;
          case '>=':
            return delta >= 0;
          case '<':
            return delta < 0;
          case '<=':
            return delta <= 0;
          case '~':
            return delta >= 0 && v[0] === major && (length < 2 || v[1] === minor);
          case '^':
            return (
              delta >= 0 &&
              v[0] === major &&
              (major !== 0 ||
                length < 2 ||
                (v[1] === minor && (minor !== 0 || length < 3 || v[2] === patch)))
            );
          default:
            return target.every((n, i) => v[i] === n);
        }
      });
    }
    alternatives.push(predicates);
  }
  return (v: number[]) => alternatives.some((clause) => clause.every((test) => test(v)));
}
export function satisfiesCapabilityVersion(value: string, range = '*'): boolean {
  const parts = version(value);
  return !!parts && !!compileRange(range)?.(parts);
}

function matchesScalar(type: string, value: unknown) {
  switch (type) {
    case 'null':
      return value === null;
    case 'number':
      return Number.isFinite(value);
    case 'integer':
      return Number.isSafeInteger(value);
    case 'string':
    case 'boolean':
      return typeof value === type;
    default:
      return false;
  }
}
const fields: Record<string, string[]> = {
  object: ['properties', 'required', 'additionalProperties'],
  array: ['items', 'minItems', 'maxItems'],
  string: ['minLength', 'maxLength', 'enum'],
  integer: ['minimum', 'maximum', 'enum'],
  number: ['minimum', 'maximum', 'enum'],
  boolean: ['enum'],
  null: [],
  file: [],
};
function validSchema(schema: unknown, input: boolean, depth = 0, budget = { nodes: 0 }): boolean {
  if (
    ++budget.nodes > 512 ||
    depth > 12 ||
    !plain(schema) ||
    typeof schema.type !== 'string' ||
    !Object.hasOwn(fields, schema.type)
  )
    return false;
  const type = schema.type;
  if (Object.keys(schema).some((k) => k !== 'type' && !fields[type].includes(k))) return false;
  if (type === 'file') return input;
  if (type === 'object') {
    const props = schema.properties === undefined ? {} : schema.properties;
    return (
      plain(props) &&
      Object.entries(props).every(
        ([k, v]) => safeKey(k) && validSchema(v, input, depth + 1, budget)
      ) &&
      (schema.required === undefined || strings(schema.required, (k) => Object.hasOwn(props, k))) &&
      (schema.additionalProperties === undefined ||
        typeof schema.additionalProperties === 'boolean')
    );
  }
  if (type === 'array' && !validSchema(schema.items, input, depth + 1, budget)) return false;
  if (
    schema.enum !== undefined &&
    (!Array.isArray(schema.enum) ||
      !schema.enum.length ||
      !schema.enum.every((v) => matchesScalar(type, v)))
  )
    return false;
  const [min, max] = fields[type].filter((k) => /^m(in|ax)/.test(k)).map((k) => schema[k]);
  const bound = (v: unknown) =>
    v === undefined ||
    (typeof v === 'number' &&
      Number.isFinite(v) &&
      (type === 'number' || (Number.isSafeInteger(v) && (type === 'integer' || v >= 0))));
  return (
    bound(min) && bound(max) && !(typeof min === 'number' && typeof max === 'number' && min > max)
  );
}

export function validateCapabilityValue(schema: PluginCapabilitySchema, value: unknown): void {
  function check(s: PluginCapabilitySchema, x: unknown): boolean {
    if (s.type === 'file')
      return (
        plain(x) &&
        Object.keys(x).length === 2 &&
        typeof x.grantId === 'string' &&
        !!x.grantId &&
        typeof x.targetPath === 'string' &&
        !!x.targetPath
      );
    if (s.type === 'object') {
      if (!plain(x) || s.required?.some((k) => !Object.hasOwn(x, k))) return false;
      return Object.entries(x).every(
        ([k, v]) =>
          safeKey(k) &&
          (s.properties && Object.hasOwn(s.properties, k)
            ? check(s.properties[k], v)
            : s.additionalProperties !== false)
      );
    }
    if (s.type === 'array')
      return (
        Array.isArray(x) &&
        x.length >= (s.minItems ?? 0) &&
        x.length <= (s.maxItems ?? Infinity) &&
        x.every((v) => check(s.items!, v))
      );
    if (!matchesScalar(s.type, x) || (s.enum && !s.enum.some((v) => v === x))) return false;
    if (typeof x === 'string')
      return x.length >= (s.minLength ?? 0) && x.length <= (s.maxLength ?? Infinity);
    if (typeof x === 'number') return x >= (s.minimum ?? -Infinity) && x <= (s.maximum ?? Infinity);
    return true;
  }
  if (!check(schema, value)) throw new Error('PLUGIN_CAPABILITY_SCHEMA_INVALID');
}

export function validateCapabilityDeclarations(
  value: unknown,
  pluginId: string
): asserts value is PluginCapabilityDeclaration[] {
  function invalid(field: string): never {
    throw new Error('PLUGIN_CAPABILITY_INVALID: ' + field);
  }
  if (!Array.isArray(value)) invalid('capabilities');
  const seen = new Set<string>();
  for (const [i, raw] of value.entries()) {
    const field = 'capabilities[' + i + ']';
    if (!plain(raw) || !name(raw.id)) invalid(field + '.id');
    const qualified = raw.id.startsWith(pluginId + '.') ? raw.id : pluginId + '.' + raw.id;
    if (seen.has(qualified)) invalid(field + ' duplicate id');
    seen.add(qualified);
    if (
      !name(raw.kind) ||
      (!['media-source', 'metadata-provider', 'transformer', 'importer', 'service'].includes(
        raw.kind
      ) &&
        !raw.kind.includes('.'))
    )
      invalid(field + '.kind');
    if (!strings(raw.operations, (s) => safeKey(s) && !!s.trim()) || !raw.operations.length)
      invalid(field + '.operations');
    if (raw.version !== undefined && !version(raw.version)) invalid(field + '.version');
    if (raw.match !== undefined) {
      const m = raw.match;
      if (
        !plain(m) ||
        (m.hosts !== undefined && !strings(m.hosts, (s) => /^[a-z0-9.-]+(?::\d+)?$/i.test(s))) ||
        (m.schemes !== undefined && !strings(m.schemes, (s) => /^[a-z][a-z0-9+.-]*$/i.test(s))) ||
        (m.mimeTypes !== undefined && !strings(m.mimeTypes, (s) => /^[\w.+-]+\/[\w.+-]+$/.test(s)))
      )
        invalid(field + '.match');
    }
    if (raw.operationContracts === undefined) continue;
    if (!plain(raw.operationContracts)) invalid(field + '.operationContracts');
    for (const [key, op] of Object.entries(raw.operationContracts)) {
      if (
        !raw.operations.includes(key) ||
        !plain(op) ||
        Object.keys(op).some(
          (k) =>
            ![
              'version',
              'inputSchema',
              'outputSchema',
              'timeoutMs',
              'callerPermissions',
              'providerPermissions',
              'automation',
              'writes',
              'idempotent',
            ].includes(k)
        ) ||
        (op.automation !== undefined && typeof op.automation !== 'boolean') ||
        (op.writes !== undefined && typeof op.writes !== 'boolean') ||
        (op.idempotent !== undefined && typeof op.idempotent !== 'boolean') ||
        (op.version !== undefined && !version(op.version)) ||
        (op.timeoutMs !== undefined &&
          (typeof op.timeoutMs !== 'number' ||
            !Number.isInteger(op.timeoutMs) ||
            op.timeoutMs < 1 ||
            op.timeoutMs > 2147483647)) ||
        (op.inputSchema !== undefined && !validSchema(op.inputSchema, true)) ||
        (op.outputSchema !== undefined && !validSchema(op.outputSchema, false)) ||
        (op.callerPermissions !== undefined && !strings(op.callerPermissions, name)) ||
        (op.providerPermissions !== undefined && !strings(op.providerPermissions, name))
      )
        invalid(field + '.operationContracts.' + key);
    }
  }
}

export function validateCapabilityDependencies(
  value: unknown
): asserts value is PluginCapabilityDependency[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value)) throw new Error('PLUGIN_DEPENDENCY_INVALID: dependencies');
  const seen = new Set<string>();
  for (const [i, d] of value.entries()) {
    if (
      !plain(d) ||
      !name(d.capability) ||
      (d.providerPluginId !== undefined && !name(d.providerPluginId)) ||
      (d.operation !== undefined &&
        (typeof d.operation !== 'string' || !safeKey(d.operation) || !d.operation.trim())) ||
      (d.optional !== undefined && typeof d.optional !== 'boolean') ||
      (d.versionRange !== undefined && !compileRange(d.versionRange))
    )
      throw new Error('PLUGIN_DEPENDENCY_INVALID: dependencies[' + i + ']');
    const key = JSON.stringify([d.capability, d.operation, d.providerPluginId]);
    if (seen.has(key)) throw new Error('PLUGIN_DEPENDENCY_INVALID: duplicate dependency');
    seen.add(key);
  }
}
