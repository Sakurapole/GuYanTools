import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import {
  validateCapabilityDependencies,
  type PluginCapabilityDependency,
  type PluginCapabilityProviderSummary,
} from '@guyantools/plugin-sdk';
import { PluginApiError } from './plugin_api_error';
import { CapabilityRegistry, dependencyMatches } from './capability_registry';
export type { PluginCapabilityDependency } from '@guyantools/plugin-sdk';
export function validateDependencyDeclarations(dependencies: unknown): void {
  validateCapabilityDependencies(dependencies);
}

function candidates(
  consumer: string,
  dependency: PluginCapabilityDependency,
  items: PluginCapabilityProviderSummary[],
  preferences?: CapabilityRegistry
) {
  const pin =
    dependency.providerPluginId ?? preferences?.getDefaultProvider(consumer, dependency.capability);
  return items.filter(
    (item) =>
      item.pluginId !== consumer &&
      (!pin || pin === item.pluginId) &&
      dependencyMatches(item, dependency)
  );
}
export function resolvePluginDependencies(
  record: Pick<InstalledPluginRecord, 'manifest'>,
  registry: CapabilityRegistry
) {
  const { id, dependencies = [] } = record.manifest;
  const missing: PluginCapabilityDependency[] = [];
  const ambiguous: PluginCapabilityDependency[] = [];
  const resolved: Array<{ dependency: string; providerPluginId: string; qualifiedId: string }> = [];
  const items = registry.list();
  for (const dependency of dependencies) {
    const providers = candidates(id, dependency, items, registry);
    if (providers.length !== 1) {
      if (!dependency.optional) (providers.length ? ambiguous : missing).push(dependency);
      continue;
    }
    const provider = providers[0];
    resolved.push({
      dependency: dependency.capability,
      providerPluginId: provider.pluginId,
      qualifiedId: provider.qualifiedId,
    });
  }
  return { satisfied: !missing.length && !ambiguous.length, missing, ambiguous, resolved };
}
export function assertPluginDependencies(
  record: Pick<InstalledPluginRecord, 'manifest'>,
  registry: CapabilityRegistry
) {
  const result = resolvePluginDependencies(record, registry);
  if (result.ambiguous.length)
    throw new PluginApiError(
      'INVALID_INPUT',
      'PLUGIN_DEPENDENCY_AMBIGUOUS: ' + result.ambiguous.map((d) => d.capability).join(', ')
    );
  if (result.missing.length)
    throw new PluginApiError(
      'INCOMPATIBLE_HOST',
      'PLUGIN_DEPENDENCY_MISSING: ' + result.missing.map((d) => d.capability).join(', ')
    );
  return result;
}
export function orderPluginActivations(
  records: InstalledPluginRecord[],
  preferences?: CapabilityRegistry
): InstalledPluginRecord[] {
  const byId = new Map(records.map((record) => [record.manifest.id, record]));
  const catalog = new CapabilityRegistry();
  for (const { manifest } of records) catalog.register(manifest.id, manifest.capabilities ?? []);
  const items = catalog.list();
  const ordered: InstalledPluginRecord[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(record: InstalledPluginRecord) {
    const { id, dependencies = [] } = record.manifest;
    if (visited.has(id)) return;
    if (visiting.has(id))
      throw new PluginApiError(
        'INVALID_INPUT',
        'PLUGIN_DEPENDENCY_CYCLE: ' + [...visiting, id].join(' -> ')
      );
    visiting.add(id);
    for (const dependency of dependencies) {
      if (dependency.optional) continue;
      const providers = candidates(id, dependency, items, preferences);
      if (providers.length > 1)
        throw new PluginApiError(
          'INVALID_INPUT',
          'PLUGIN_DEPENDENCY_AMBIGUOUS: ' + dependency.capability
        );
      // Missing providers are diagnosed per consumer by assertPluginDependencies during startup.
      if (providers[0]) visit(byId.get(providers[0].pluginId)!);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(record);
  }
  for (const record of [...records].sort((a, b) => a.manifest.id.localeCompare(b.manifest.id)))
    visit(record);
  return ordered;
}
