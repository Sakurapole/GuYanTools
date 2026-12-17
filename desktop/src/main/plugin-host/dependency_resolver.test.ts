import { describe, expect, it } from 'vitest';
import {
  resolvePluginDependencies,
  assertPluginDependencies,
  orderPluginActivations,
} from './dependency_resolver';
import { CapabilityRouter } from './capability_router';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';

function record(
  dependencies?: Array<{ capability: string; optional?: boolean }>
): Pick<InstalledPluginRecord, 'manifest'> {
  return {
    manifest: {
      schemaVersion: '1.1',
      id: 'guyantools.consumer',
      name: 'consumer',
      displayName: 'Consumer',
      version: '1.0.0',
      description: '',
      pluginApiVersion: '1.0.0',
      hostVersionRange: '>=1.0.0',
      trustLevel: 'sandboxed',
      runtime: 'ui',
      entry: { ui: 'index.html' },
      permissions: [],
      capabilities: [],
      contributes: {},
      ...(dependencies ? { dependencies } : {}),
    },
  };
}

describe('PluginCapabilityDependency resolver', () => {
  it('starts capability providers before their consumers and rejects cycles', () => {
    const provider = record() as InstalledPluginRecord;
    provider.manifest.id = 'guyantools.provider';
    provider.manifest.capabilities = [
      { id: 'source', kind: 'media-source', operations: ['resolve'] },
    ];
    const consumer = record([
      { capability: 'guyantools.provider.source' },
    ]) as InstalledPluginRecord;
    expect(orderPluginActivations([consumer, provider]).map((item) => item.manifest.id)).toEqual([
      'guyantools.provider',
      'guyantools.consumer',
    ]);
    provider.manifest.dependencies = [{ capability: 'guyantools.consumer.output' }];
    consumer.manifest.capabilities = [{ id: 'output', kind: 'transformer', operations: ['run'] }];
    expect(() => orderPluginActivations([consumer, provider])).toThrow('PLUGIN_DEPENDENCY_CYCLE');
  });
  it('satisfies dependencies when another plugin provides the capability', () => {
    const router = new CapabilityRouter();
    router.register('guyantools.provider', [
      {
        id: 'source',
        kind: 'media-source',
        operations: ['resolve'],
      },
    ]);
    const result = resolvePluginDependencies(
      record([{ capability: 'guyantools.provider.source' }]),
      router
    );
    expect(result.satisfied).toBe(true);
    expect(result.resolved[0].providerPluginId).toBe('guyantools.provider');
  });

  it('fails when a required dependency is missing', () => {
    const router = new CapabilityRouter();
    const consumer = record([{ capability: 'guyantools.provider.source' }]);
    expect(() => assertPluginDependencies(consumer, router)).toThrow('PLUGIN_DEPENDENCY_MISSING');
  });

  it('allows optional missing dependencies', () => {
    const router = new CapabilityRouter();
    const result = resolvePluginDependencies(
      record([{ capability: 'guyantools.provider.source', optional: true }]),
      router
    );
    expect(result.satisfied).toBe(true);
    expect(result.missing).toHaveLength(0);
  });
});

it('resolves ranges, qualified names, pinned providers, and operation versions consistently', () => {
  const router = new CapabilityRouter();
  for (const pluginId of ['a', 'b']) {
    router.register(pluginId, [
      {
        id: 'object.read',
        kind: 'custom.reader',
        version: '1.0.0',
        operations: ['scan'],
        operationContracts: { scan: { version: pluginId === 'a' ? '1.0.0' : '2.2.0' } },
      },
    ]);
  }
  const resolve = (extra: object) =>
    resolvePluginDependencies(record([{ capability: 'object.read', ...extra }]), router);
  expect(resolve({}).ambiguous).toHaveLength(1);
  expect(resolve({ operation: 'scan', versionRange: '^2.0.0' }).resolved[0].providerPluginId).toBe(
    'b'
  );
  expect(resolve({ versionRange: '^2.0.0' }).missing).toHaveLength(1);
  expect(resolve({ providerPluginId: 'a' }).resolved[0].providerPluginId).toBe('a');
  expect(resolvePluginDependencies(record([{ capability: 'read' }]), router).satisfied).toBe(false);
  expect(
    resolvePluginDependencies(record([{ capability: 'b.object.read' }]), router).resolved[0]
      .providerPluginId
  ).toBe('b');
  router.setDefaultProvider('guyantools.consumer', 'object.read', 'b');
  expect(resolve({}).resolved[0].providerPluginId).toBe('b');
  router.unregister('b');
  expect(resolve({}).satisfied).toBe(false);
});
it('orders competing providers by a host preference and leaves optional edges out of cycles', () => {
  const router = new CapabilityRouter();
  const consumer = record([{ capability: 'source' }]) as InstalledPluginRecord;
  const providers = ['x', 'y'].map((id) => {
    const item = record([{ capability: 'other', optional: true }]) as InstalledPluginRecord;
    item.manifest.id = id;
    item.manifest.capabilities = [{ id: 'source', operations: ['read'], kind: 'importer' }];
    return item;
  });
  expect(() => orderPluginActivations([consumer, ...providers])).toThrow(
    'PLUGIN_DEPENDENCY_AMBIGUOUS'
  );
  router.setDefaultProvider(consumer.manifest.id, 'source', 'y');
  expect(orderPluginActivations([consumer, ...providers], router)[0].manifest.id).toBe('y');
});
