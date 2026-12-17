import { isPluginEventName } from '@guyantools/plugin-sdk';
import type {
  WorkflowBinding,
  WorkflowCondition,
  WorkflowData,
  WorkflowDefinition,
  WorkflowMapping,
  WorkflowNode,
  WorkflowType,
  WorkflowValidation,
  WorkflowValue,
} from '@/contracts/plugin_workflow';

const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const types = ['string', 'boolean', 'number', 'array', 'object'];
export class WorkflowError extends Error {}
export function check(value: unknown, code: string): asserts value {
  if (!value) throw new WorkflowError(code);
}
function key(name: string) {
  return typeof name === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(name) && !forbidden.has(name);
}
function identifier(name?: string) {
  return typeof name === 'string' && name.length <= 200 && name.split('.').every(key);
}
function object(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}
/** Limit traversal before serialization, including aliased or cyclic IPC values. */
export function jsonSize(value: unknown): number {
  let count = 0;
  let remaining = 131072;
  function visit(v: unknown, depth: number) {
    check(depth <= 16 && ++count <= 8192, 'VALUE_BUDGET');
    if (typeof v === 'string') {
      remaining -= v.length;
      check(remaining >= 0, 'VALUE_BUDGET');
      return;
    }
    if (v === null || typeof v === 'boolean' || Number.isFinite(v)) return;
    if (Array.isArray(v)) {
      check(v.length <= 8192, 'VALUE_BUDGET');
      for (const item of v) visit(item, depth + 1);
      return;
    }
    check(object(v), 'INVALID_VALUE');
    for (const [name, child] of Object.entries(v)) {
      remaining -= name.length;
      check(remaining >= 0 && !forbidden.has(name), 'INVALID_KEY');
      visit(child, depth + 1);
    }
  }
  visit(value, 0);
  const bytes = Buffer.byteLength(JSON.stringify(value));
  check(bytes <= 131072, 'VALUE_BUDGET');
  return bytes;
}
function kind(value: unknown) {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}
function range(value: number | undefined, min: number, max: number) {
  return value === undefined || (Number.isInteger(value) && value >= min && value <= max);
}
function fields(value: unknown, allowed: string[]) {
  check(object(value) && Object.keys(value).every((k) => allowed.includes(k)), 'UNKNOWN_FIELD');
}
export interface Plan {
  order: string[];
  dependencies: Map<string, Set<string>>;
  nodes: Map<string, WorkflowNode>;
}
export function compileWorkflow(d: WorkflowDefinition): Plan {
  jsonSize(d);
  fields(d, [
    'version',
    'id',
    'name',
    'enabled',
    'trigger',
    'inputs',
    'nodes',
    'outputs',
    'timeoutMs',
  ]);
  check(
    d.version === 1 &&
      identifier(d.id) &&
      typeof d.name === 'string' &&
      d.name.trim() &&
      d.name.length <= 128 &&
      typeof d.enabled === 'boolean',
    'INVALID_DEFINITION'
  );
  check(
    range(d.timeoutMs, 1, 120000) &&
      Array.isArray(d.nodes) &&
      d.nodes.length >= 1 &&
      d.nodes.length <= 64,
    'GRAPH_BUDGET'
  );
  check(
    d.inputs === undefined || (Array.isArray(d.inputs) && d.inputs.length <= 64),
    'INVALID_INPUTS'
  );
  const inputs = new Map<string, WorkflowType>();
  for (const input of d.inputs ?? []) {
    fields(input, ['name', 'type', 'default', 'required']);
    check(
      key(input.name) &&
        !inputs.has(input.name) &&
        types.includes(input.type) &&
        (input.required === undefined || typeof input.required === 'boolean'),
      'INVALID_INPUT'
    );
    check(input.default === undefined || kind(input.default) === input.type, 'INVALID_DEFAULT');
    inputs.set(input.name, input.type);
  }
  const nodes = new Map<string, WorkflowNode>();
  const dependencies = new Map<string, Set<string>>();
  for (const node of d.nodes) {
    check(node && key(node.id) && !nodes.has(node.id), 'INVALID_NODE_ID');
    nodes.set(node.id, node);
  }
  function binding(b: WorkflowBinding, deps?: Set<string>, eventOnly = false): string | undefined {
    check(b && typeof b === 'object', 'INVALID_BINDING');
    if ('value' in b) {
      fields(b, ['value']);
      return kind(b.value);
    }
    fields(b, ['ref', 'type']);
    check(
      identifier(b.ref) && (b.type === undefined || types.includes(b.type)),
      'INVALID_REFERENCE'
    );
    const [root, id, ...path] = b.ref.split('.');
    let inferred: string | undefined;
    if (root === 'event') {
      check(
        d.trigger.type === 'event' &&
          ['data', 'name', 'id', 'timestamp', 'pluginId'].includes(id) &&
          (!path.length || id === 'data'),
        'INVALID_EVENT_REFERENCE'
      );
      if (!path.length)
        inferred = id === 'data' ? 'object' : id === 'timestamp' ? 'number' : 'string';
    } else if (root === 'input' && !eventOnly) {
      check(inputs.has(id), 'UNKNOWN_INPUT');
      inferred = inputs.get(id);
    } else {
      check(root === 'nodes' && nodes.has(id) && !eventOnly, 'UNKNOWN_NODE');
      deps?.add(id);
      const node = nodes.get(id)!;
      if (node.type === 'condition') inferred = 'boolean';
      if (node.type === 'map') {
        if (path.length) check(Object.hasOwn(node.inputs ?? {}, path[0]), 'UNKNOWN_MAP_FIELD');
        inferred = 'object';
      }
    }
    if (path.length) {
      check(!inferred || inferred === 'array' || inferred === 'object', 'INVALID_PATH');
      inferred = undefined;
    }
    check(!b.type || !inferred || b.type === inferred, 'REFERENCE_TYPE');
    return b.type ?? inferred;
  }
  function mapping(m?: WorkflowMapping, deps?: Set<string>, eventOnly = false) {
    if (m === undefined) return;
    check(object(m) && Object.keys(m).length <= 64, 'INVALID_MAPPING');
    for (const [name, b] of Object.entries(m)) {
      check(key(name), 'INVALID_KEY');
      const type = binding(b, deps, eventOnly);
      if (eventOnly)
        check(inputs.has(name) && (!type || inputs.get(name) === type), 'INVALID_EVENT_INPUT');
    }
  }
  if (d.trigger?.type === 'event') {
    fields(d.trigger, ['type', 'event', 'inputs']);
    check(isPluginEventName(d.trigger.event), 'INVALID_EVENT');
    mapping(d.trigger.inputs, undefined, true);
    for (const input of d.inputs ?? [])
      check(
        !input.required ||
          input.default !== undefined ||
          Object.hasOwn(d.trigger.inputs ?? {}, input.name),
        'MISSING_EVENT_INPUT'
      );
  } else {
    fields(d.trigger, ['type']);
    check(d.trigger.type === 'manual', 'INVALID_TRIGGER');
  }
  let attempts = 0,
    edges = 0;
  for (const node of nodes.values()) {
    const common = ['id', 'title', 'type', 'dependsOn', 'when', 'onError', 'position'];
    const action = [...common, 'inputs', 'pluginId', 'timeoutMs', 'write', 'retries'];
    if (node.type === 'command') {
      fields(node, [...action, 'commandId']);
      check(
        identifier(node.pluginId) &&
          identifier(node.commandId) &&
          node.commandId!.startsWith(node.pluginId + '.'),
        'INVALID_COMMAND'
      );
    } else if (node.type === 'capability') {
      fields(node, [...action, 'capabilityId', 'operation']);
      check(
        identifier(node.pluginId) && identifier(node.capabilityId) && identifier(node.operation),
        'INVALID_CAPABILITY'
      );
    } else {
      check(node.type === 'map' || (node.type === 'condition' && node.when), 'INVALID_NODE');
      fields(node, node.type === 'map' ? [...common, 'inputs'] : common);
    }
    if (node.position !== undefined) {
      fields(node.position, ['x', 'y']);
      check(
        Number.isFinite(node.position.x) && Number.isFinite(node.position.y),
        'INVALID_POSITION'
      );
    }
    check(
      node.title === undefined || (typeof node.title === 'string' && node.title.length <= 128),
      'INVALID_TITLE'
    );
    check(
      node.onError === undefined || ['stop', 'continue'].includes(node.onError),
      'INVALID_POLICY'
    );
    check(range(node.retries, 0, 3) && range(node.timeoutMs, 1, 60000), 'INVALID_BUDGET');
    attempts += 1 + (node.retries ?? 0);
    check(
      node.dependsOn === undefined ||
        (Array.isArray(node.dependsOn) && node.dependsOn.every((id) => nodes.has(id))),
      'UNKNOWN_DEPENDENCY'
    );
    const deps = new Set(node.dependsOn);
    check(deps.size === (node.dependsOn?.length ?? 0), 'DUPLICATE_DEPENDENCY');
    dependencies.set(node.id, deps);
    mapping(node.inputs, deps);
    if (node.when !== undefined) {
      const c = node.when;
      fields(c, ['op', 'left', 'right']);
      check(
        ['eq', 'ne', 'contains', 'startsWith', 'endsWith', 'exists', 'gt', 'lt'].includes(c.op) &&
          (c.op === 'exists') === (c.right === undefined),
        'INVALID_CONDITION'
      );
      const left = binding(c.left, deps),
        right = c.right === undefined ? undefined : binding(c.right, deps);
      if (c.op !== 'exists') {
        const expected = ['gt', 'lt'].includes(c.op)
          ? 'number'
          : ['eq', 'ne'].includes(c.op)
            ? undefined
            : 'string';
        check(
          (!left || !right || left === right) &&
            [left, right].every(
              (t) => !t || (expected ? t === expected : !['array', 'object'].includes(t))
            ),
          'CONDITION_TYPE'
        );
      }
    }
    if (node.write !== undefined) {
      fields(node.write, ['target', 'conflict']);
      const type = binding(node.write.target, deps);
      check(
        (!type || type === 'string') &&
          ['rename', 'overwrite', 'fail', 'skip'].includes(node.write.conflict),
        'INVALID_WRITE'
      );
    }
    edges += deps.size;
  }
  mapping(d.outputs);
  check(edges <= 256 && attempts <= 96, 'GRAPH_BUDGET');
  const order: string[] = [];
  const stack = new Set<string>();
  function visit(id: string) {
    if (order.includes(id)) return;
    check(!stack.has(id), 'CYCLE');
    stack.add(id);
    dependencies.get(id)!.forEach(visit);
    stack.delete(id);
    order.push(id);
  }
  nodes.forEach((_, id) => visit(id));
  return { order, dependencies, nodes };
}
export function validateWorkflow(d: WorkflowDefinition): WorkflowValidation {
  try {
    return { valid: true, errors: [], order: compileWorkflow(d).order };
  } catch (error) {
    return {
      valid: false,
      order: [],
      errors: [error instanceof WorkflowError ? error.message : 'INVALID_DEFINITION'],
    };
  }
}

export interface Scope {
  input: WorkflowData;
  nodes: WorkflowData;
  event?: unknown;
}
export function resolve(b: WorkflowBinding, scope: Scope): WorkflowValue | undefined {
  if ('value' in b) return b.value;
  let value: unknown = scope;
  for (const part of b.ref.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part))
      return undefined;
    value = (value as WorkflowData)[part];
  }
  check(b.type === undefined || kind(value) === b.type, 'REFERENCE_TYPE');
  return value as WorkflowValue;
}
export function mapValues(
  mapping: WorkflowMapping | undefined,
  scope: Scope,
  optional = false
): WorkflowData {
  const result: WorkflowData = {};
  for (const [key, binding] of Object.entries(mapping ?? {})) {
    const value = resolve(binding, scope);
    if (value === undefined) {
      check(optional, 'MISSING_REFERENCE');
      continue;
    }
    result[key] = value;
  }
  jsonSize(result);
  return result;
}
export function inputValues(definition: WorkflowDefinition, provided: WorkflowData): WorkflowData {
  check(object(provided), 'INVALID_INPUT');
  jsonSize(provided);
  const result: WorkflowData = {};
  const specs = definition.inputs ?? [];
  for (const name of Object.keys(provided))
    check(
      specs.some((s) => s.name === name),
      'UNKNOWN_INPUT'
    );
  for (const spec of specs) {
    const value = Object.hasOwn(provided, spec.name) ? provided[spec.name] : spec.default;
    if (value === undefined) {
      check(!spec.required, 'MISSING_INPUT');
      continue;
    }
    check(kind(value) === spec.type, 'INPUT_TYPE');
    result[spec.name] = value;
  }
  jsonSize(result);
  return result;
}
export function evaluate(c: WorkflowCondition, scope: Scope): boolean {
  const left = resolve(c.left, scope);
  if (c.op === 'exists') return left !== undefined && left !== null;
  const right = resolve(c.right!, scope);
  if (left === undefined || right === undefined) return false;
  if (c.op === 'eq' || c.op === 'ne') {
    check(
      kind(left) === kind(right) && !['object', 'array'].includes(kind(left)),
      'CONDITION_TYPE'
    );
    return c.op === 'eq' ? left === right : left !== right;
  }
  if (c.op === 'gt' || c.op === 'lt') {
    check(typeof left === 'number' && typeof right === 'number', 'CONDITION_TYPE');
    return c.op === 'gt' ? left > right : left < right;
  }
  check(typeof left === 'string' && typeof right === 'string', 'CONDITION_TYPE');
  return c.op === 'contains'
    ? left.includes(right)
    : c.op === 'startsWith'
      ? left.startsWith(right)
      : left.endsWith(right);
}
