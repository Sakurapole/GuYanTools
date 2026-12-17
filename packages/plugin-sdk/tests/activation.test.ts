import { describe, expect, it } from 'vitest';
import {
  matchesActivationEvent,
  resolveActivationEvents,
  shouldActivateOnStartup,
  validateActivationPolicy,
  type PluginActivationPolicy,
} from '../src/activation';

const manifest = {
  id: 'demo.plugin',
  contributes: {
    commands: [{ id: 'demo.plugin.run' }],
    pages: [{ id: 'home' }],
    widgets: [{ id: 'stats' }],
  },
  activationEvents: [
    'onCommand:demo.plugin.run',
    'onPage:home',
    'onWidgetVisible:stats',
    'onEvent:app.started',
  ],
  keepAlive: true,
  idleTimeoutMs: 30000,
} satisfies PluginActivationPolicy & { id: string; contributes: unknown };

describe('plugin activation declarations', () => {
  it('defaults pooled workers to four lazy triggers and respects explicit policies', () => {
    const pooled = { workerRuntime: 'pooled' };
    expect(resolveActivationEvents(pooled)).toEqual([
      'onCommand',
      'onWidgetVisible',
      'onPage',
      'onEvent',
    ]);
    expect(shouldActivateOnStartup(pooled)).toBe(false);
    expect(matchesActivationEvent(pooled, 'onStartup')).toBe(false);
    for (const event of manifest.activationEvents)
      expect(matchesActivationEvent(pooled, event)).toBe(true);
    expect(matchesActivationEvent({ ...pooled, activationEvents: ['onPage'] }, 'onCommand')).toBe(
      false
    );
    expect(shouldActivateOnStartup({ ...pooled, activationEvents: ['onStartup'] })).toBe(true);
    expect(shouldActivateOnStartup({ workerRuntime: 'browser' })).toBe(true);
  });
  it('preserves eager startup for legacy manifests and supports explicit startup', () => {
    validateActivationPolicy({});
    expect(shouldActivateOnStartup({})).toBe(true);
    expect(shouldActivateOnStartup({ activationEvents: ['onStartup', 'onCommand'] })).toBe(true);
    expect(shouldActivateOnStartup(manifest)).toBe(false);
  });
  it('matches only the specified target or its declared event family', () => {
    validateActivationPolicy(manifest);
    for (const event of manifest.activationEvents)
      expect(matchesActivationEvent(manifest, event)).toBe(true);
    expect(matchesActivationEvent(manifest, 'onCommand:demo.plugin.other')).toBe(false);
    expect(matchesActivationEvent(manifest, 'onPage')).toBe(false);
    expect(matchesActivationEvent({ activationEvents: ['onPage'] }, 'onPage:home')).toBe(true);
  });
  it.each(
    [
      null,
      {},
      [],
      ['onMissing'],
      ['onStartup:foo'],
      ['onPage:'],
      ['onPage:home:extra'],
      ['onPage:missing'],
      ['onPage:home', 'onPage:home'],
      ['onEvent:unknown'],
      ['onCommand:foreign.run'],
      ['onWidgetVisible:missing'],
      [true],
    ].map((events) => ({ events }))
  )('rejects invalid event declarations %#', ({ events }) => {
    expect(() => validateActivationPolicy({ ...manifest, activationEvents: events })).toThrow(
      'PLUGIN_ACTIVATION_INVALID'
    );
  });
  it.each([
    { keepAlive: 'yes' },
    { keepAlive: null },
    ...[null, 0, -1, 0.5, Infinity, 2147483648].map((idleTimeoutMs) => ({ idleTimeoutMs })),
  ])('rejects invalid lifecycle options %#', (policy) => {
    expect(() => validateActivationPolicy(policy)).toThrow('PLUGIN_ACTIVATION_INVALID');
  });
});
