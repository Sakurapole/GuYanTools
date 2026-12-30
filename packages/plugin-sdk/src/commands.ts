const visibility = [
  'public',
  'internal',
  'widget',
  'tray',
  'main-window',
  'context',
  'background',
  'automation',
  'browser',
] as const;
const modes = ['action', 'view', 'background'] as const;
const valueTypes = ['string', 'number', 'integer', 'boolean', 'object', 'array'] as const;

export type PluginCommandVisibility = (typeof visibility)[number];
export type PluginCommandSource =
  PluginCommandVisibility | 'menu' | 'shortcut' | 'quick-launch' | 'event' | 'browser';
export type PluginCommandResultType = (typeof valueTypes)[number] | 'void';

export interface PluginCommandArgument {
  name: string;
  type: (typeof valueTypes)[number];
  label?: string;
  description?: string;
  required?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
}

export interface PluginCommandContribution {
  id: string;
  title: string;
  description?: string;
  visibility?: PluginCommandVisibility;
  mode?: (typeof modes)[number];
  keywords?: string[];
  arguments?: PluginCommandArgument[];
  resultType?: PluginCommandResultType;
  timeoutMs?: number;
  cancellable?: boolean;
  /** Allows the host to request an automatic retry. */
  idempotent?: boolean;
  /** Workflows require an explicit target and a native confirmation for writes. */
  writes?: boolean;
}

export interface PluginCommandProgress {
  /** Percentage from 0 through 100. */
  progress: number;
  message?: string;
}

const publicSources: PluginCommandSource[] = [
  'public',
  'internal',
  'widget',
  'context',
  'menu',
  'tray',
  'main-window',
  'shortcut',
  'quick-launch',
];

/** The host supplies the source. Only the owning runtime may use internal. */
export function isCommandAllowed(
  command: PluginCommandContribution,
  source: PluginCommandSource
): boolean {
  switch (command.visibility) {
    case undefined:
      return publicSources.includes(source) || source === 'background' || source === 'event';
    case 'public':
      return publicSources.includes(source) || source === 'browser';
    case 'browser':
      return source === 'browser';
    case 'background':
      return source === 'background' || source === 'event';
    case 'internal':
    case 'widget':
    case 'tray':
    case 'main-window':
    case 'context':
    case 'automation':
      return source === command.visibility;
    default:
      return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validTimeout(ms: number) {
  return Number.isInteger(ms) && ms > 0 && ms <= 2_147_483_647;
}

function validArgument(arg: PluginCommandArgument) {
  if (!isRecord(arg) || !nonempty(arg.name) || !valueTypes.includes(arg.type)) return false;
  if (arg.label !== undefined && !nonempty(arg.label)) return false;
  if (arg.description !== undefined && typeof arg.description !== 'string') return false;
  if (arg.required !== undefined && typeof arg.required !== 'boolean') return false;
  const { type, min, max, minLength, maxLength } = arg;
  for (const bound of [min, max]) {
    if (bound === undefined) continue;
    if (type !== 'integer' && type !== 'number') return false;
    if (!Number.isFinite(bound) || (type === 'integer' && !Number.isSafeInteger(bound)))
      return false;
  }
  for (const length of [minLength, maxLength]) {
    if (length === undefined) continue;
    if (type !== 'string' || !Number.isSafeInteger(length) || length < 0) return false;
  }
  return (
    (min === undefined || max === undefined || min <= max) &&
    (minLength === undefined || maxLength === undefined || minLength <= maxLength)
  );
}

/** Shared by package validation and the host. Missing visibility retains legacy event access. */
export function validateCommandContributions(
  commands: unknown,
  pluginId: string
): asserts commands is PluginCommandContribution[] | undefined {
  if (commands === undefined) return;
  if (!Array.isArray(commands))
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: commands must be an array');
  const ids = new Set<string>();
  const prefix = pluginId + '.';
  for (const [index, command] of (commands as PluginCommandContribution[]).entries()) {
    const invalid = (field: string): never => {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: commands[' + index + '] invalid ' + field);
    };
    if (
      !isRecord(command) ||
      !nonempty(pluginId) ||
      !nonempty(command.id) ||
      command.id.length > 200 ||
      !command.id.startsWith(prefix) ||
      !/^[\w-]+(?:\.[\w-]+)*$/.test(command.id.slice(prefix.length)) ||
      ids.has(command.id)
    )
      invalid('or duplicate id');
    ids.add(command.id);
    if (!nonempty(command.title)) invalid('title');
    if (command.description !== undefined && typeof command.description !== 'string')
      invalid('description');
    if (command.visibility !== undefined && !visibility.includes(command.visibility))
      invalid('visibility');
    if (command.mode !== undefined && !modes.includes(command.mode)) invalid('mode');
    if (
      command.keywords !== undefined &&
      (!Array.isArray(command.keywords) || !command.keywords.every(nonempty))
    )
      invalid('keywords');
    if (command.timeoutMs !== undefined && !validTimeout(command.timeoutMs)) invalid('timeoutMs');
    for (const key of ['cancellable', 'idempotent', 'writes'] as const) {
      if (command[key] !== undefined && typeof command[key] !== 'boolean') invalid(key);
    }
    if (
      command.resultType !== undefined &&
      command.resultType !== 'void' &&
      !valueTypes.includes(command.resultType)
    )
      invalid('resultType');
    if (command.arguments === undefined) continue;
    if (!Array.isArray(command.arguments)) invalid('arguments');
    const names = new Set<string>();
    for (const arg of command.arguments) {
      if (!validArgument(arg) || names.has(arg.name)) invalid('or duplicate argument');
      names.add(arg.name);
    }
  }
}

function matches(type: PluginCommandResultType, value: unknown): boolean {
  switch (type) {
    case 'void':
      return value === undefined;
    case 'object':
      return isRecord(value);
    case 'array':
      return Array.isArray(value);
    case 'integer':
      return Number.isSafeInteger(value);
    case 'number':
      return Number.isFinite(value);
    case 'string':
    case 'boolean':
      return typeof value === type;
    default:
      return false;
  }
}

/** Validate only declared arguments, preserving host-supplied context and legacy payloads. */
export function validateCommandPayload(command: PluginCommandContribution, payload: unknown): void {
  if (!command.arguments?.length) return;
  const error = 'PLUGIN_COMMAND_ARGUMENT_INVALID: ' + command.id;
  if (payload !== undefined && !isRecord(payload)) throw new Error(error);
  for (const arg of command.arguments) {
    const value =
      isRecord(payload) && Object.hasOwn(payload, arg.name) ? payload[arg.name] : undefined;
    if (value === undefined && !arg.required) continue;
    if (
      !matches(arg.type, value) ||
      (typeof value === 'number' &&
        (value < (arg.min ?? -Infinity) || value > (arg.max ?? Infinity))) ||
      (typeof value === 'string' &&
        (value.length < (arg.minLength ?? 0) || value.length > (arg.maxLength ?? Infinity)))
    ) {
      throw new Error(error + '.' + arg.name);
    }
  }
}

export function validateCommandResult(command: PluginCommandContribution, result: unknown): void {
  if (command.resultType !== undefined && !matches(command.resultType, result)) {
    throw new Error('PLUGIN_COMMAND_RESULT_INVALID: ' + command.id);
  }
}

export function validateCommandProgress(value: unknown): asserts value is PluginCommandProgress {
  if (
    !isRecord(value) ||
    typeof value.progress !== 'number' ||
    !Number.isFinite(value.progress) ||
    value.progress < 0 ||
    value.progress > 100 ||
    (value.message !== undefined && typeof value.message !== 'string')
  ) {
    throw new Error('PLUGIN_COMMAND_PROGRESS_INVALID');
  }
}

/** The caller may shorten a declared deadline. Keep legacy numeric overrides when absent. */
export function commandTimeoutMs(command: PluginCommandContribution, requested?: number): number {
  const declared = command.timeoutMs;
  if (
    (declared !== undefined && !validTimeout(declared)) ||
    (requested !== undefined && !validTimeout(requested))
  ) {
    throw new Error('PLUGIN_COMMAND_TIMEOUT_INVALID: ' + command.id);
  }
  return declared === undefined ? (requested ?? 10000) : Math.min(declared, requested ?? declared);
}

export function normalizeCommandContribution(command: PluginCommandContribution) {
  return {
    ...command,
    timeoutMs: commandTimeoutMs(command),
    cancellable: command.cancellable ?? false,
    idempotent: command.idempotent ?? false,
  };
}

export function canRetryCommand(
  command: PluginCommandContribution,
  trigger: 'user' | 'automatic'
): boolean {
  return trigger === 'user' || (trigger === 'automatic' && command.idempotent === true);
}
