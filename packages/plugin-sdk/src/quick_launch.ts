import { isCommandAllowed, type PluginCommandContribution } from './commands.js';

/** Resources are user-selected descriptors. No raw paths, process ids or ambient clipboard data. */
export type PluginQuickLaunchInput =
  | { type: 'text' | 'url'; text: string }
  | { type: 'file'; name: string; size: number }
  | { type: 'directory'; name: string }
  | { type: 'image'; name: string; mime: 'image/png' | 'image/jpeg'; dataUrl: string }
  | { type: 'window'; title: string };

export type PluginQuickLaunchRule =
  | { type: 'text'; prefix?: string }
  | { type: 'regex'; pattern: string }
  | { type: 'url'; hosts?: string[] }
  | { type: 'file'; extensions?: string[] }
  | { type: 'image' | 'directory' }
  | { type: 'window'; titleIncludes?: string };

export interface PluginQuickLaunchContribution {
  id: string;
  title: string;
  subtitle?: string;
  /** A short text glyph, never a remote image URL. */
  icon?: string;
  keywords?: string[];
  commandId: string;
  match: PluginQuickLaunchRule;
  /** Explicit activation opts in to live queries until the user leaves this provider. */
  dynamic?: boolean;
}

export type PluginQuickLaunchAction =
  | { type: 'copy'; label: string; text: string }
  | { type: 'page'; label: string; pageId: string }
  | {
      type: 'command';
      label: string;
      commandId: string;
      payload?: Record<string, string | number | boolean>;
    };

/** Dynamic commands return an array. The first action is the Enter action. */
export interface PluginQuickLaunchResult {
  id: string;
  title: string;
  subtitle?: string;
  icon?: string;
  preview?: string;
  actions: PluginQuickLaunchAction[];
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function short(value: unknown, limit = 128): value is string {
  return typeof value === 'string' && value.length <= limit && !!value.trim();
}
function id(value: unknown) {
  return short(value, 200) && /^[\w.-]+$/.test(value);
}
function list(value: unknown, pattern?: RegExp) {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.length > 0 &&
      value.length <= 16 &&
      value.every((v) => short(v) && (!pattern || pattern.test(v))))
  );
}
function only(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).every((key) => keys.includes(key));
}
function presentation(value: Record<string, unknown>) {
  return (
    id(value.id) &&
    short(value.title) &&
    (value.subtitle === undefined || short(value.subtitle, 512)) &&
    (value.icon === undefined || short(value.icon, 8))
  );
}

// Anchored single-character atoms with at most one variable repetition. No groups,
// branches, lookaround or backreferences. This also keeps failed matches bounded.
function patternFor(pattern: unknown): RegExp | undefined {
  if (!short(pattern, 96) || !pattern.startsWith('^')) return;
  const body = pattern.slice(1, pattern.endsWith('$') ? -1 : undefined);
  if (!body) return;
  const atom =
    /(?:\\[dswDSW.+?*^$(){}\[\]\\|]|\[[a-zA-Z0-9_ .#:+\-]+\]|[^\\(){}\[\]|*+?^$])([+*?]|\{\d{1,3}(?:,\d{1,3})?\})?/y;
  let repetitions = 0;
  while (atom.lastIndex < body.length) {
    const token = atom.exec(body);
    if (!token || (token[1] && ++repetitions > 1)) return;
  }
  try {
    return new RegExp(pattern, 'u');
  } catch {
    return;
  }
}

function validRule(rule: unknown): rule is PluginQuickLaunchRule {
  if (!record(rule)) return false;
  switch (rule.type) {
    case 'text':
      return only(rule, ['type', 'prefix']) && (rule.prefix === undefined || short(rule.prefix));
    case 'regex':
      return only(rule, ['type', 'pattern']) && !!patternFor(rule.pattern);
    case 'url':
      return only(rule, ['type', 'hosts']) && list(rule.hosts, /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i);
    case 'file':
      return only(rule, ['type', 'extensions']) && list(rule.extensions, /^[a-z0-9_-]{1,16}$/i);
    case 'window':
      return (
        only(rule, ['type', 'titleIncludes']) &&
        (rule.titleIncludes === undefined || short(rule.titleIncludes))
      );
    case 'image':
    case 'directory':
      return only(rule, ['type']);
    default:
      return false;
  }
}

export function validateQuickLaunchContributions(
  entries: unknown,
  commands: readonly PluginCommandContribution[] = []
): asserts entries is PluginQuickLaunchContribution[] | undefined {
  if (entries === undefined) return;
  if (!Array.isArray(entries) || entries.length > 32)
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: quickLaunch');
  const ids = new Set<unknown>();
  for (const [index, entry] of entries.entries()) {
    const command = commands.find((c) => c.id === entry?.commandId);
    if (
      !record(entry) ||
      !only(entry, [
        'id',
        'title',
        'subtitle',
        'icon',
        'keywords',
        'commandId',
        'dynamic',
        'match',
      ]) ||
      !presentation(entry) ||
      ids.has(entry.id) ||
      !list(entry.keywords) ||
      !validRule(entry.match) ||
      (entry.dynamic !== undefined && typeof entry.dynamic !== 'boolean') ||
      !command ||
      !isCommandAllowed(command, 'quick-launch') ||
      command.arguments?.some((arg) => arg.name === 'input' && arg.type !== 'object') ||
      (entry.dynamic && command.resultType && command.resultType !== 'array')
    ) {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: quickLaunch[' + index + ']');
    }
    ids.add(entry.id);
  }
}

export function matchesQuickLaunchRule(
  rule: PluginQuickLaunchRule,
  input: PluginQuickLaunchInput
): boolean {
  if (!validRule(rule) || ('text' in input && (!input.text.trim() || input.text.length > 4096)))
    return false;
  switch (rule.type) {
    case 'text':
      return (
        input.type === 'text' &&
        input.text.toLowerCase().startsWith(rule.prefix?.toLowerCase() ?? '')
      );
    case 'regex':
      return input.type === 'text' && !!patternFor(rule.pattern)?.test(input.text);
    case 'url': {
      if (input.type !== 'url') return false;
      try {
        const url = new URL(input.text);
        return (
          ['http:', 'https:'].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          (!rule.hosts || rule.hosts.some((host) => host.toLowerCase() === url.hostname))
        );
      } catch {
        return false;
      }
    }
    case 'file':
      return (
        input.type === 'file' &&
        (!rule.extensions ||
          rule.extensions.some((ext) => input.name.toLowerCase().endsWith('.' + ext.toLowerCase())))
      );
    case 'window':
      return (
        input.type === 'window' &&
        input.title.toLowerCase().includes(rule.titleIncludes?.toLowerCase() ?? '')
      );
    default:
      return rule.type === input.type;
  }
}

function validAction(action: unknown) {
  if (!record(action) || !short(action.label, 64)) return false;
  switch (action.type) {
    case 'copy':
      return only(action, ['type', 'label', 'text']) && short(action.text, 4096);
    case 'page':
      return only(action, ['type', 'label', 'pageId']) && id(action.pageId);
    case 'command': {
      if (!only(action, ['type', 'label', 'commandId', 'payload']) || !id(action.commandId))
        return false;
      const payload = action.payload;
      return (
        payload === undefined ||
        (record(payload) &&
          Object.keys(payload).length <= 16 &&
          Object.entries(payload).every(
            ([key, value]) =>
              id(key) &&
              !['__proto__', 'constructor', 'prototype'].includes(key) &&
              (typeof value === 'boolean' ||
                Number.isFinite(value) ||
                (typeof value === 'string' && value.length <= 1024))
          ))
      );
    }
    default:
      return false;
  }
}

export function validateQuickLaunchResults(
  results: unknown
): asserts results is PluginQuickLaunchResult[] {
  const error = 'PLUGIN_QUICK_LAUNCH_RESULT_INVALID';
  if (!Array.isArray(results) || results.length > 20) throw new Error(error);
  const ids = new Set<unknown>();
  for (const item of results) {
    if (
      !record(item) ||
      !only(item, ['id', 'title', 'subtitle', 'icon', 'preview', 'actions']) ||
      !presentation(item) ||
      ids.has(item.id) ||
      (item.preview !== undefined && !short(item.preview, 4096)) ||
      !Array.isArray(item.actions) ||
      !item.actions.length ||
      item.actions.length > 6 ||
      !item.actions.every(validAction)
    )
      throw new Error(error);
    ids.add(item.id);
  }
  if (JSON.stringify(results).length > 131072) throw new Error(error);
}
