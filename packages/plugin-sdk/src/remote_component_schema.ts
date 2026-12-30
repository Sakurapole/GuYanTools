export type RemoteValue = string | number | boolean;
export type RemoteData = RemoteValue | null | RemoteData[] | { [key: string]: RemoteData };

export type RemoteShape = {
  optional?: boolean;
  nullable?: boolean;
} & (
  | { kind: 'string' | 'boolean' | 'number' | 'undefined' | 'void' | 'null' }
  | { kind: 'tree' | 'url' | 'css' | 'classes' }
  | { kind: 'literal'; value: RemoteValue }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'union'; members: readonly RemoteShape[] }
  | { kind: 'array'; items: RemoteShape }
  | { kind: 'record'; values: RemoteShape }
  | { kind: 'object'; fields: Record<string, RemoteShape> }
);

export interface RemoteComponentProperty {
  shape: RemoteShape;
  attribute?: string;
  required?: boolean;
}

export interface RemoteComponentContract {
  props: Record<string, RemoteComponentProperty>;
  events: Record<string, RemoteShape>;
  slots: readonly string[];
  calls: Record<string, RemoteShape>;
}

export function isRemoteRecord(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

function dataKey(key: string) {
  return key.length <= 128 && !['__proto__', 'prototype', 'constructor', 'toJSON'].includes(key);
}

export function isRemoteScalar(value: unknown): value is RemoteValue {
  return typeof value === 'string'
    ? value.length <= 8192
    : typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

/** Transport data only. Disallow accessors, cycles, sparse arrays, and exotic objects. */
export function isRemoteData(value: unknown): value is RemoteData {
  let remaining = 10000;
  function visit(item: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 24) return false;
    if (item === null || isRemoteScalar(item)) return true;
    if (Array.isArray(item)) {
      if (item.length > 1024 || Object.keys(item).length !== item.length) return false;
      for (let index = 0; index < item.length; index++) {
        const entry = Object.getOwnPropertyDescriptor(item, index);
        if (!entry || !('value' in entry) || !visit(entry.value, depth + 1)) return false;
      }
      return true;
    }
    if (!isRemoteRecord(item)) return false;
    const fields = Object.getOwnPropertyDescriptors(item);
    return (
      Object.keys(fields).length <= 128 &&
      Object.entries(fields).every(
        ([key, field]) => dataKey(key) && 'value' in field && visit(field.value, depth + 1)
      )
    );
  }
  return visit(value, 0);
}

export function isRemoteExternalUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

function treeNode(value: unknown): boolean {
  if (
    !isRemoteRecord(value) ||
    typeof value.id !== 'string' ||
    !value.id ||
    typeof value.label !== 'string'
  )
    return false;
  return (
    ['tooltip', 'meta', 'badge', 'iconText', 'kind'].every(
      (key) => value[key] === undefined || typeof value[key] === 'string'
    ) &&
    ['disabled', 'selectable'].every(
      (key) => value[key] === undefined || typeof value[key] === 'boolean'
    ) &&
    (value.children === undefined ||
      (Array.isArray(value.children) && value.children.every(treeNode)))
  );
}

function matches(shape: RemoteShape, value: unknown): boolean {
  if (shape.optional && value === undefined) return true;
  if (shape.nullable && value === null) return true;
  switch (shape.kind) {
    case 'string':
    case 'boolean':
    case 'number':
      return typeof value === shape.kind && isRemoteScalar(value);
    case 'undefined':
    case 'void':
      return value === undefined;
    case 'null':
      return value === null;
    case 'literal':
      return value === shape.value;
    case 'enum':
      return typeof value === 'string' && shape.values.includes(value);
    case 'union':
      return shape.members.some((item) => matches(item, value));
    case 'array':
      return Array.isArray(value) && value.every((item) => matches(shape.items, item));
    case 'record':
      return (
        isRemoteRecord(value) && Object.values(value).every((item) => matches(shape.values, item))
      );
    case 'object':
      return (
        isRemoteRecord(value) &&
        Object.keys(value).every((key) => Object.hasOwn(shape.fields, key)) &&
        Object.entries(shape.fields).every(([key, field]) => matches(field, value[key]))
      );
    case 'tree':
      return treeNode(value);
    case 'url':
      return value === '' || isRemoteExternalUrl(value);
    case 'css':
      return (
        typeof value === 'string' ||
        (isRemoteRecord(value) &&
          Object.entries(value).every(
            ([key, property]) =>
              /^(?:--)?[a-z][\w-]*$/i.test(key) &&
              (typeof property === 'string' || typeof property === 'number')
          ))
      );
    case 'classes':
      return (
        typeof value === 'string' ||
        (Array.isArray(value) &&
          value.every((item) => typeof item === 'string' && !/\s/.test(item))) ||
        (isRemoteRecord(value) &&
          Object.entries(value).every(
            ([key, item]) => !/\s/.test(key) && typeof item === 'boolean'
          ))
      );
  }
}

export function matchesRemoteShape(shape: RemoteShape, value: unknown): boolean {
  return (value === undefined || isRemoteData(value)) && matches(shape, value);
}

export function remotePropValue(shape: RemoteShape, value: RemoteData): RemoteData {
  if (typeof value !== 'string') return value;
  if (shape.kind === 'boolean' || (shape.kind === 'literal' && typeof shape.value === 'boolean')) {
    if (value === '' || value === 'true') return true;
    if (value === 'false') return false;
  }
  if (shape.kind === 'number' && value.trim() !== '' && Number.isFinite(Number(value)))
    return Number(value);
  if (shape.kind === 'union' && !matches(shape, value)) {
    for (const member of shape.members) {
      const converted = remotePropValue(member, value);
      if (matches(member, converted)) return converted;
    }
  }
  return value;
}

/** Read declared fields from library events, including the numeric subset of pointer events. */
export function projectRemoteDetail(shape: RemoteShape, value: unknown): unknown {
  if (shape.kind === 'void' || shape.kind === 'undefined') return undefined;
  if (shape.kind === 'object' && value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(shape.fields)) {
      const raw = (value as Record<string, unknown>)[key];
      if (raw !== undefined) result[key] = projectRemoteDetail(field, raw);
    }
    return result;
  }
  if (shape.kind === 'tree' && isRemoteRecord(value)) {
    const { id, label, tooltip, meta, badge, iconText, kind, disabled, selectable } = value;
    return Object.fromEntries(
      Object.entries({
        id,
        label,
        tooltip,
        meta,
        badge,
        iconText,
        kind,
        disabled,
        selectable,
      }).filter(([, field]) => field !== undefined)
    );
  }
  return value;
}
