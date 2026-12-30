import { isCommandAllowed, type PluginCommandContribution } from './commands.js';

export interface PluginTrayStyle {
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
  density?: 'compact' | 'comfortable';
  width?: 'narrow' | 'regular' | 'wide';
  /** Six-digit hex color, used for the icon, tint and controls. */
  accent?: string;
}

interface TrayEntry {
  id: string;
  description?: string;
  icon?: string;
  style?: PluginTrayStyle;
}

interface TrayCommand extends TrayEntry {
  label: string;
  commandId: string;
  payload?: Record<string, unknown>;
}

export type PluginTrayValue = boolean | string | number;
export type PluginTrayState = Record<string, PluginTrayValue>;

export type PluginTrayControl = TrayCommand &
  (
    | { kind: 'action' }
    | { kind: 'toggle'; value?: boolean }
    | { kind: 'select'; value?: string; options: { value: string; label: string }[] }
    | { kind: 'slider'; value?: number; min: number; max: number; step?: number; unit?: string }
  );

export interface PluginTrayCard extends TrayEntry {
  kind: 'card';
  title: string;
  collapsible?: boolean;
  defaultExpanded?: boolean;
  layout?: 'stack' | 'grid';
  /** A read-only command returning a map of control ids to current values. */
  stateCommandId?: string;
  controls: PluginTrayControl[];
}

export type PluginTrayItem = TrayCommand & { kind: 'item' };
export type PluginTrayNode =
  | { kind: 'separator'; id: string }
  | PluginTrayItem
  | (TrayEntry & {
      kind: 'submenu';
      label: string;
      defaultExpanded?: boolean;
      items: PluginTrayNode[];
    })
  | PluginTrayCard;

export interface PluginTrayContribution {
  items: PluginTrayNode[];
}

function invalid(field: string): never {
  throw new Error('PLUGIN_TRAY_INVALID: ' + field);
}

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function fields(input: unknown, allowed: string[]): asserts input is Record<string, unknown> {
  if (!record(input) || Object.keys(input).some((key) => !allowed.includes(key)))
    invalid('unsupported field or object');
}

function text(value: unknown, max = 120): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= max;
}

function checkStyle(style: unknown) {
  if (style === undefined) return;
  if (
    !record(style) ||
    Object.keys(style).some((key) => !['tone', 'density', 'width', 'accent'].includes(key))
  )
    invalid('style');
  for (const [name, options] of Object.entries({
    tone: ['neutral', 'accent', 'success', 'warning', 'danger'],
    density: ['compact', 'comfortable'],
    width: ['narrow', 'regular', 'wide'],
  })) {
    const value = style[name];
    if (value !== undefined && (typeof value !== 'string' || !options.includes(value)))
      invalid('style.' + name);
  }
  if (
    style.accent !== undefined &&
    (typeof style.accent !== 'string' || !/^#[\da-f]{6}$/i.test(style.accent))
  )
    invalid('style.accent');
}

function checkPayload(input: unknown) {
  if (input === undefined) return;
  let remaining = 128;
  function json(value: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 5) return false;
    if (Array.isArray(value)) return value.every((item) => json(item, depth + 1));
    if (record(value))
      return Object.entries(value).every(
        ([key, item]) =>
          text(key) &&
          !['constructor', 'prototype', '__proto__'].includes(key) &&
          json(item, depth + 1)
      );
    return (
      value === null ||
      typeof value === 'boolean' ||
      Number.isFinite(value) ||
      (typeof value === 'string' && value.length <= 2048)
    );
  }
  if (!record(input) || !json(input, 0) || JSON.stringify(input).length > 4096) invalid('payload');
}

export function validTrayValue(
  control: PluginTrayControl | PluginTrayItem,
  value: unknown
): boolean {
  switch (control.kind) {
    case 'toggle':
      return typeof value === 'boolean';
    case 'select':
      return control.options.some((option) => option.value === value);
    case 'slider': {
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < control.min ||
        value > control.max
      )
        return false;
      const steps = (value - control.min) / (control.step ?? 1);
      return Math.abs(steps - Math.round(steps)) < 1e-7;
    }
    default:
      return value === undefined;
  }
}

/** Called with the owning plugin's validated command declarations. */
export function validateTrayContributions(
  input: unknown,
  commands: ReadonlyMap<string, PluginCommandContribution>,
  permissions: readonly string[] | undefined
): asserts input is PluginTrayContribution | undefined {
  if (input === undefined) return;
  for (const grant of ['ui.tray', 'commands.execute']) {
    if (!Array.isArray(permissions) || !permissions.includes(grant))
      throw new Error('PLUGIN_PERMISSION_INVALID: tray requires ' + grant);
  }
  fields(input, ['items']);
  const ids = new Set<string>();
  const base = ['kind', 'id', 'description', 'icon', 'style'];
  const action = [...base, 'label', 'commandId', 'payload'];
  function command(id: unknown) {
    const declaration = typeof id === 'string' && commands.get(id);
    if (!declaration || !isCommandAllowed(declaration, 'tray')) invalid('command reference');
    return declaration;
  }
  function common(node: unknown): asserts node is Record<string, unknown> {
    if (!record(node) || !text(node.id) || !/^[\w][\w.:-]*$/.test(node.id) || ids.has(node.id))
      invalid('invalid or duplicate id');
    ids.add(node.id);
    if (ids.size > 128) invalid('too many nodes');
    if (node.description !== undefined && !text(node.description, 240)) invalid('description');
    if (node.icon !== undefined && !text(node.icon, 32)) invalid('icon');
    if (node.defaultExpanded !== undefined && typeof node.defaultExpanded !== 'boolean')
      invalid('defaultExpanded');
    checkStyle(node.style);
  }
  function checkAction(node: Record<string, unknown>) {
    if (!text(node.label)) invalid('label');
    command(node.commandId);
    checkPayload(node.payload);
  }
  function control(node: unknown) {
    common(node);
    checkAction(node);
    switch (node.kind) {
      case 'action':
        fields(node, action);
        return;
      case 'toggle':
        fields(node, [...action, 'value']);
        break;
      case 'select': {
        fields(node, [...action, 'value', 'options']);
        if (!Array.isArray(node.options) || !node.options.length || node.options.length > 32)
          invalid('options');
        const values = new Set<string>();
        for (const option of node.options) {
          fields(option, ['value', 'label']);
          if (!text(option.label) || !text(option.value) || values.has(option.value))
            invalid('option');
          values.add(option.value);
        }
        break;
      }
      case 'slider':
        fields(node, [...action, 'value', 'min', 'max', 'step', 'unit']);
        if (
          typeof node.min !== 'number' ||
          typeof node.max !== 'number' ||
          !Number.isFinite(node.max - node.min) ||
          node.min >= node.max ||
          (node.step !== undefined &&
            (typeof node.step !== 'number' ||
              !Number.isFinite(node.step) ||
              node.step <= 0 ||
              node.step > node.max - node.min)) ||
          (node.unit !== undefined && !text(node.unit, 8))
        )
          invalid('slider range');
        break;
      default:
        invalid('control kind');
    }
    if (
      node.value !== undefined &&
      !validTrayValue(node as unknown as PluginTrayControl, node.value)
    )
      invalid('control value');
  }
  function visit(items: unknown, depth: number) {
    if (depth > 4 || !Array.isArray(items) || !items.length || items.length > 32)
      invalid('items or nesting depth');
    for (const node of items) {
      common(node);
      switch (node.kind) {
        case 'separator':
          fields(node, ['kind', 'id']);
          break;
        case 'item':
          fields(node, action);
          checkAction(node);
          break;
        case 'submenu':
          fields(node, [...base, 'label', 'defaultExpanded', 'items']);
          if (!text(node.label)) invalid('submenu label');
          visit(node.items, depth + 1);
          break;
        case 'card':
          fields(node, [
            ...base,
            'title',
            'defaultExpanded',
            'collapsible',
            'controls',
            'layout',
            'stateCommandId',
          ]);
          if (
            !text(node.title) ||
            (node.collapsible !== undefined && typeof node.collapsible !== 'boolean') ||
            (node.layout !== undefined && node.layout !== 'stack' && node.layout !== 'grid') ||
            !Array.isArray(node.controls) ||
            !node.controls.length ||
            node.controls.length > 16
          )
            invalid('card');
          if (node.stateCommandId !== undefined) {
            const read = command(node.stateCommandId);
            if (
              read.resultType !== 'object' ||
              read.writes ||
              !read.idempotent ||
              read.arguments?.some((arg) => arg.required)
            )
              invalid('stateCommandId');
          }
          node.controls.forEach(control);
          break;
        default:
          invalid('node kind');
      }
    }
  }
  visit(input.items, 0);
}
