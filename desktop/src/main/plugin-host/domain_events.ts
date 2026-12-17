import type { PluginEventName } from '@guyantools/plugin-sdk';

export interface PluginDomainEvent {
  name: PluginEventName;
  data: Record<string, unknown>;
  workspaceKey?: string;
  pluginId?: string;
}

type Listener = (event: PluginDomainEvent) => void;
const listeners = new Set<Listener>();

export function onPluginDomainEvent(listener: Listener): () => void {
  const subscription: Listener = (event) => listener(event);
  listeners.add(subscription);
  return () => {
    listeners.delete(subscription);
  };
}

// This is a main-process source only. PluginHost owns authorization and delivery.
export function emitPluginDomainEvent(event: PluginDomainEvent): void {
  for (const listener of [...listeners]) {
    if (!listeners.has(listener)) continue;
    const report = () => console.warn('[PluginDomainEvent] Listener failed', event.name);
    try {
      // Delivery failures must never roll back or retry the originating operation.
      Promise.resolve(listener(event)).catch(report);
    } catch {
      report();
    }
  }
}

// Some persisted identifiers originate from layout imports or renderer input.
export function isDomainIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
}
