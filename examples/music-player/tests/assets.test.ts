import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { tracks } from '../src/ui/library';
import config from '../vite.config';

it('emits the six original tracks and covers at the package IDs without writing a build', () => {
  const emitFile = vi.fn();
  Reflect.apply(config.plugins[0].buildStart, { emitFile }, []);
  expect(tracks).toHaveLength(6);
  expect(emitFile).toHaveBeenCalledTimes(12);
  for (const track of tracks) {
    for (const [folder, ref] of [['tracks', track.src], ['covers', track.cover]]) {
      const name = track.id + (folder === 'tracks' ? '.ogg' : '.webp');
      expect(ref).toBe('asset:dist/assets/' + name);
      const source = readFileSync('src/ui/' + folder + '/' + name);
      const asset = emitFile.mock.calls.find(([file]) => file.fileName === 'assets/' + name)?.[0];
      expect(asset?.type).toBe('asset');
      expect(source.equals(asset.source)).toBe(true);
    }
  }
});
