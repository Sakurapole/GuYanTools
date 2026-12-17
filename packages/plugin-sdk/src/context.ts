import type { PluginCommandSource } from './commands.js';

export interface PluginCommandContext {
  source: PluginCommandSource | 'app' | 'command' | 'extension';
  workspaceKey?: string;
  resource?: {
    origin: 'local' | 'ftp' | 'knowledge';
    kind: 'file' | 'directory' | 'image' | 'video' | 'markdown' | 'document';
    /** Lowercase, without the leading dot. */
    extension?: string;
    /** Knowledge node identifier. Never a filesystem path. */
    id?: string;
    /** Local selection fingerprint, consumed by the host and never forwarded. */
    fingerprint?: string;
    /** Host-issued read-only grant, scoped to this invocation. */
    file?: { grantId: string; name: string };
  };
  selection?: { count: number; hasText?: boolean; text?: string };
  widget?: { pluginId?: string; widgetId: string; instanceId: string };
}

export interface PluginMenuContribution {
  id: string;
  title: string;
  target: 'app' | 'context';
  commandId: string;
  when?: string;
  /** Explicit request for user-approved content. Conditions only inspect metadata. */
  input?: 'text' | 'file';
}

function fields(c: PluginCommandContext) {
  return {
    source: c.source,
    workspaceKey: c.workspaceKey,
    'resource.origin': c.resource?.origin,
    'resource.kind': c.resource?.kind,
    'resource.extension': c.resource?.extension,
    'selection.count': c.selection?.count,
    'selection.hasText': c.selection?.hasText,
    'widget.pluginId': c.widget?.pluginId,
    'widget.widgetId': c.widget?.widgetId,
    'widget.instanceId': c.widget?.instanceId,
  };
}

// Parse every branch, including unreachable ones. Missing operands cannot become
// a match via negation, inequality, or a short-circuited expression.
function evaluate(expression: string, context: PluginCommandContext): boolean {
  const invalid = (): never => {
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: menus.when');
  };
  if (typeof expression !== 'string' || expression.length > 512) invalid();
  const token =
    /\s*(===?|!==?|&&|\|\||[!()]|>=?|<=?|"[^"\\\r\n]*"|\x27[^\x27\\\r\n]*\x27|[a-zA-Z][\w.]*|\d+)/y;
  const tokens: string[] = [];
  const input = expression.trim();
  while (token.lastIndex < input.length) {
    const match = token.exec(input) ?? invalid();
    if (tokens.push(match[1]) > 128) invalid();
  }
  let i = 0;
  let missing = false;
  const data = fields(context);
  function take(value: string) {
    if (tokens[i] !== value) return false;
    i++;
    return true;
  }
  function atom(): boolean {
    if (take('!')) return !atom();
    if (take('(')) {
      const result = or();
      if (!take(')')) invalid();
      return result;
    }
    if (take('true')) return true;
    if (take('false')) return false;
    const key = tokens[i++];
    if (!Object.hasOwn(data, key)) invalid();
    const value = data[key as keyof typeof data];
    if (value === undefined) missing = true;
    const op = tokens[i];
    if (!op || [')', '||', '&&'].includes(op)) return Boolean(value);
    i++;
    const literal = tokens[i++] ?? invalid();
    const expected = /^["\x27]/.test(literal)
      ? literal.slice(1, -1)
      : literal === 'true'
        ? true
        : literal === 'false'
          ? false
          : /^\d+$/.test(literal) && Number.isSafeInteger(Number(literal))
            ? Number(literal)
            : invalid();
    const expectedType =
      key === 'selection.count' ? 'number' : key === 'selection.hasText' ? 'boolean' : 'string';
    if (typeof expected !== expectedType) invalid();
    if (op === '==' || op === '===') return value === expected;
    if (op === '!=' || op === '!==') return value !== expected;
    if (key !== 'selection.count' || typeof expected !== 'number') return invalid();
    const count = data['selection.count'] ?? 0;
    switch (op) {
      case '<':
        return count < expected;
      case '>':
        return count > expected;
      case '<=':
        return count <= expected;
      case '>=':
        return count >= expected;
      default:
        return invalid();
    }
  }
  function and() {
    let result = atom();
    while (take('&&')) result = atom() && result;
    return result;
  }
  function or() {
    let result = and();
    while (take('||')) result = and() || result;
    return result;
  }
  const result = or();
  if (i !== tokens.length) invalid();
  return !missing && result;
}

export function matchesPluginWhen(
  when: string | undefined,
  context: PluginCommandContext
): boolean {
  if (when === undefined) return true;
  try {
    return evaluate(when, context);
  } catch {
    return false;
  }
}

export function validateMenuContributions(entries: unknown, commandIds: ReadonlySet<string>): void {
  if (entries === undefined) return;
  if (!Array.isArray(entries))
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: menus must be an array');
  const ids = new Set<string>();
  for (const entry of entries as PluginMenuContribution[]) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      typeof entry.id !== 'string' ||
      !/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/.test(entry.id) ||
      ids.has(entry.id) ||
      typeof entry.title !== 'string' ||
      !entry.title.trim() ||
      !['app', 'context'].includes(entry.target) ||
      typeof entry.commandId !== 'string' ||
      !commandIds.has(entry.commandId) ||
      (entry.input !== undefined &&
        (entry.target !== 'context' || !['text', 'file'].includes(entry.input)))
    ) {
      throw new Error(
        'PLUGIN_CONTRIBUTION_INVALID: invalid or duplicate menu or command reference'
      );
    }
    ids.add(entry.id);
    if (entry.when !== undefined) evaluate(entry.when, { source: entry.target });
  }
}
