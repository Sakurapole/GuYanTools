import type { MusicVisualizerDefinition } from '@/contracts/music_visualizer';

/** Renderer-side registry for host-owned music visualizers. */
export class MusicVisualizerRegistry {
  private readonly definitions = new Map<string, MusicVisualizerDefinition>();

  register(definition: MusicVisualizerDefinition) {
    if (!definition || !/^[a-z][a-z0-9-]{1,63}$/.test(definition.id))
      throw new Error('MUSIC_VISUALIZER_ID_INVALID');
    if (!definition.label || typeof definition.mount !== 'function')
      throw new Error('MUSIC_VISUALIZER_DEFINITION_INVALID');
    if (this.definitions.has(definition.id)) throw new Error('MUSIC_VISUALIZER_CONFLICT: ' + definition.id);
    this.definitions.set(definition.id, definition);
    let active = true;
    return {
      id: definition.id,
      unregister: () => {
        if (!active) return;
        active = false;
        this.definitions.delete(definition.id);
      },
    };
  }

  get(id: string) {
    return this.definitions.get(id);
  }

  list() {
    return [...this.definitions.values()].sort((left, right) => (left.order ?? 500) - (right.order ?? 500));
  }
}
