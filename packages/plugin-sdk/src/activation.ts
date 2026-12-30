import { isPluginEventName } from './events.js';

const triggers = ['onCommand', 'onWidgetVisible', 'onPage', 'onEvent'] as const;
type Trigger = (typeof triggers)[number];
export type PluginActivationEvent = 'onStartup' | Trigger | `${Trigger}:${string}`;
export interface PluginActivationPolicy {
  workerRuntime?: string;
  activationEvents?: readonly PluginActivationEvent[];
  /** A residency request only. The host checks user approval separately. */
  keepAlive?: boolean;
  idleTimeoutMs?: number;
}

/** Resolve before copying a policy into a scheduler that only stores triggers. */
export function resolveActivationEvents(
  policy: PluginActivationPolicy
): readonly PluginActivationEvent[] | undefined {
  return policy.activationEvents ?? (policy.workerRuntime === 'pooled' ? triggers : undefined);
}

export function shouldActivateOnStartup(policy: PluginActivationPolicy): boolean {
  const events = resolveActivationEvents(policy);
  return events === undefined || events.includes('onStartup');
}

export function matchesActivationEvent(
  policy: PluginActivationPolicy,
  event: PluginActivationEvent
): boolean {
  const events = resolveActivationEvents(policy);
  if (!events) return true;
  return events.includes(event) || events.includes(event.split(':', 1)[0] as PluginActivationEvent);
}

/** Accept the full manifest for contribution checks, or just the lifecycle fields. */
export function validateActivationPolicy(input: unknown): asserts input is PluginActivationPolicy {
  function invalid(field: string): never {
    throw new Error('PLUGIN_ACTIVATION_INVALID: ' + field);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('manifest');
  const { activationEvents, keepAlive, idleTimeoutMs, contributes, id } = input as Record<
    string,
    unknown
  >;
  if (keepAlive !== undefined && typeof keepAlive !== 'boolean') invalid('keepAlive');
  if (
    idleTimeoutMs !== undefined &&
    (typeof idleTimeoutMs !== 'number' ||
      !Number.isInteger(idleTimeoutMs) ||
      idleTimeoutMs < 1 ||
      idleTimeoutMs > 2_147_483_647)
  )
    invalid('idleTimeoutMs');
  if (activationEvents === undefined) return;
  if (!Array.isArray(activationEvents) || activationEvents.length === 0)
    invalid('activationEvents');
  const seen = new Set<string>();
  const collections = { onCommand: 'commands', onPage: 'pages', onWidgetVisible: 'widgets' };
  for (const [index, event] of activationEvents.entries()) {
    const field = 'activationEvents[' + index + ']';
    if (typeof event !== 'string' || seen.has(event)) invalid(field);
    seen.add(event);
    if (event === 'onStartup') continue;
    const [kind, target, ...extra] = event.split(':');
    if (!triggers.some((trigger) => trigger === kind) || extra.length) invalid(field);
    if (target === undefined) continue;
    if (!target || /\s/.test(target)) invalid(field);
    if (kind === 'onEvent') {
      if (!isPluginEventName(target)) invalid(field);
      continue;
    }
    if (kind === 'onCommand' && typeof id === 'string' && !target.startsWith(id + '.'))
      invalid(field);
    if (contributes !== undefined || id !== undefined) {
      const key = collections[kind as keyof typeof collections];
      const entries = (contributes as Record<string, unknown> | undefined)?.[key];
      if (kind === 'onWidgetVisible') {
        const desktop = (contributes as Record<string, unknown> | undefined)?.desktopWidgets;
        if (
          Array.isArray(desktop) &&
          desktop.some((entry) => entry?.render === 'remote' && entry.id === target)
        )
          continue;
      }
      if (!Array.isArray(entries) || !entries.some((entry) => entry?.id === target)) invalid(field);
    }
  }
}
