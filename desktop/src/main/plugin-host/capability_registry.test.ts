import { describe, expect, it } from 'vitest';

const declaration = {
  id: 'source',
  kind: 'media-source' as const,
  operations: ['resolve'],
  match: { hosts: ['example.com'] },
};

describe('capability registry', () => {
  it('registers capabilities under the plugin namespace', async () => {
    const { CapabilityRegistry } = await import('./capability_registry');
    const registry = new CapabilityRegistry();

    registry.register('guyantools.example', [declaration]);

    expect(registry.list()).toEqual([
      {
        ...declaration,
        pluginId: 'guyantools.example',
        qualifiedId: 'guyantools.example.source',
      },
    ]);
  });

  it('replaces only the registering plugin capabilities', async () => {
    const { CapabilityRegistry } = await import('./capability_registry');
    const registry = new CapabilityRegistry();

    registry.register('guyantools.one', [declaration]);
    registry.register('guyantools.two', [{ ...declaration, id: 'other' }]);
    registry.register('guyantools.one', [{ ...declaration, id: 'replacement' }]);

    expect(registry.list().map((item) => item.qualifiedId)).toEqual([
      'guyantools.two.other',
      'guyantools.one.replacement',
    ]);
  });
});

it('preserves the previous registration on conflicts and invalid batches', async () => {
  const { CapabilityRegistry } = await import('./capability_registry');
  const registry = new CapabilityRegistry();
  registry.register('demo.one', [declaration]);
  registry.register('demo', [{ ...declaration, id: 'keep' }]);
  expect(() => registry.register('demo', [{ ...declaration, id: 'one.source' }])).toThrow(
    'PLUGIN_CAPABILITY_CONFLICT'
  );
  expect(() => registry.register('demo', [declaration, declaration])).toThrow(
    'PLUGIN_CAPABILITY_INVALID'
  );
  expect(registry.list('demo')[0].id).toBe('keep');
});
it('isolates returned objects and emits availability until unsubscribed', async () => {
  const { CapabilityRegistry } = await import('./capability_registry');
  const registry = new CapabilityRegistry();
  const events: boolean[] = [];
  const off = registry.onAvailabilityChanged((e) => events.push(e.available));
  const [first] = registry.register('demo', [{ ...declaration, id: 'demo.source' }]);
  first.operations.push('bad');
  registry.list()[0].operations.push('also.bad');
  expect(registry.list()[0]).toMatchObject({ qualifiedId: 'demo.source', operations: ['resolve'] });
  registry.unregister('demo');
  off();
  registry.register('demo', [declaration]);
  expect(events).toEqual([true, false]);
});
