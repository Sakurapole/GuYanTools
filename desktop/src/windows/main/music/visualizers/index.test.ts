import { describe, expect, it } from 'vitest';
import { DEFAULT_MUSIC_VISUALIZER_ID, musicVisualizers } from './index';

describe('musicVisualizers registry', () => {
  it('registers the standard lyrics mode and five Folia-ported visualizers in order', () => {
    const list = musicVisualizers.list();
    expect(list.map((item) => item.id)).toEqual([
      'lyrics',
      'lumiere',
      'nebbia',
      'metaphor',
      'pendolo',
      'cappella',
    ]);
    expect(list.map((item) => item.label)).toEqual([
      '标准歌词',
      '绘光',
      '雾笺',
      '隐喻',
      '时计',
      '群唱',
    ]);
    expect(DEFAULT_MUSIC_VISUALIZER_ID).toBe('lyrics');
  });

  it('removes all four legacy visualizers', () => {
    for (const legacyId of ['aurora-lyrics', 'spectrum-ring', 'beat-ripple', 'particle-cover']) {
      expect(musicVisualizers.get(legacyId)).toBeUndefined();
    }
  });
});
