import { describe, expect, it } from 'vitest';
import { MusicVisualizerRegistry } from './registry';

describe('MusicVisualizerRegistry', () => {
  it('registers, sorts and unregisters visualizers', () => {
    const registry = new MusicVisualizerRegistry();
    const later = registry.register({ id: 'later', label: 'Later', order: 20, mount: () => undefined });
    registry.register({ id: 'first', label: 'First', order: 10, mount: () => undefined });
    expect(registry.list().map((item) => item.id)).toEqual(['first', 'later']);
    later.unregister();
    expect(registry.list().map((item) => item.id)).toEqual(['first']);
  });

  it('rejects duplicate ids', () => {
    const registry = new MusicVisualizerRegistry();
    registry.register({ id: 'aurora', label: 'Aurora', mount: () => undefined });
    expect(() => registry.register({ id: 'aurora', label: 'Aurora 2', mount: () => undefined })).toThrow(
      'MUSIC_VISUALIZER_CONFLICT'
    );
  });
});
