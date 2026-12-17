import {
  satisfiesCapabilityVersion,
  validateCapabilityDeclarations,
  type PluginCapabilityDeclaration,
  type PluginCapabilityProviderSummary,
  type PluginCapabilityAvailability,
  type PluginCapabilityDependency,
} from '@guyantools/plugin-sdk';
import { PluginApiError } from './plugin_api_error';
export type RegisteredPluginCapability = PluginCapabilityProviderSummary;
export function qualifiedCapabilityId(owner: string, id: string) {
  return id.startsWith(owner + '.') ? id : owner + '.' + id;
}
export function capabilityMatchesId(item: PluginCapabilityProviderSummary, id: string) {
  return item.qualifiedId === id || item.qualifiedId.slice(item.pluginId.length + 1) === id;
}
export function capabilityVersion(item: PluginCapabilityProviderSummary, operation?: string) {
  return (operation && item.operationContracts?.[operation]?.version) || item.version || '1.0.0';
}
export function dependencyMatches(
  item: PluginCapabilityProviderSummary,
  dependency: PluginCapabilityDependency
) {
  return (
    capabilityMatchesId(item, dependency.capability) &&
    (!dependency.providerPluginId || dependency.providerPluginId === item.pluginId) &&
    (!dependency.operation || item.operations.includes(dependency.operation)) &&
    satisfiesCapabilityVersion(
      capabilityVersion(item, dependency.operation),
      dependency.versionRange
    )
  );
}
export class CapabilityRegistry {
  protected readonly providers = new Map<string, PluginCapabilityProviderSummary>();
  private readonly subscribers = new Set<(event: PluginCapabilityAvailability) => void>();
  private readonly defaults = new Map<string, Map<string, string>>();
  onAvailabilityChanged(listener: (event: PluginCapabilityAvailability) => void) {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }
  private notify(item: PluginCapabilityProviderSummary, available: boolean) {
    for (const listener of this.subscribers) {
      try {
        listener({ pluginId: item.pluginId, qualifiedId: item.qualifiedId, available });
      } catch {
        /* One observer cannot interrupt registration. */
      }
    }
  }
  register(
    pluginId: string,
    declarations: PluginCapabilityDeclaration[]
  ): PluginCapabilityProviderSummary[] {
    validateCapabilityDeclarations(declarations, pluginId);
    const next = declarations.map((d) => ({
      ...structuredClone(d),
      pluginId,
      qualifiedId: qualifiedCapabilityId(pluginId, d.id),
    }));
    for (const item of next) {
      const old = this.providers.get(item.qualifiedId);
      if (old && old.pluginId !== pluginId)
        throw new PluginApiError(
          'INVALID_INPUT',
          'PLUGIN_CAPABILITY_CONFLICT: ' + item.qualifiedId
        );
    }
    this.unregister(pluginId);
    for (const item of next) this.providers.set(item.qualifiedId, item);
    for (const item of next) this.notify(item, true);
    return structuredClone(next);
  }
  unregister(pluginId: string): void {
    const removed = [...this.providers.values()].filter((p) => p.pluginId === pluginId);
    for (const p of removed) this.providers.delete(p.qualifiedId);
    for (const p of removed) this.notify(p, false);
  }
  list(pluginId?: string): PluginCapabilityProviderSummary[] {
    return structuredClone(
      [...this.providers.values()].filter((p) => pluginId === undefined || p.pluginId === pluginId)
    );
  }
  findByHost(host: string): PluginCapabilityProviderSummary[] {
    return this.list().filter((p) => p.match?.hosts?.includes(host));
  }
  /** Preferences are host-owned. Keep them pinned while a chosen provider is unavailable. */
  setDefaultProvider(requesterPluginId: string, capabilityId: string, providerPluginId?: string) {
    const prefs = this.defaults.get(requesterPluginId) ?? new Map<string, string>();
    if (providerPluginId === undefined) prefs.delete(capabilityId);
    else prefs.set(capabilityId, providerPluginId);
    if (prefs.size) this.defaults.set(requesterPluginId, prefs);
    else this.defaults.delete(requesterPluginId);
  }
  getDefaultProvider(requesterPluginId: string, capabilityId: string) {
    return this.defaults.get(requesterPluginId)?.get(capabilityId);
  }
}
