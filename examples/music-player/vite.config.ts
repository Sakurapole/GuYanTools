import { readFileSync } from 'node:fs';
import type { UserConfig } from 'vite';
import { tracks } from './src/ui/library';

// The pooled build owns the sole JS entry. Media stays outside the module graph.
export default {
  plugins: [{
    name: 'music-player:assets',
    apply: 'build',
    buildStart() {
      for (const { id } of tracks) {
        for (const [folder, extension] of [['tracks', 'ogg'], ['covers', 'webp']]) {
          const name = id + '.' + extension;
          const source = readFileSync(new URL('./src/ui/' + folder + '/' + name, import.meta.url));
          this.emitFile({ type: 'asset', fileName: 'assets/' + name, source });
        }
      }
    },
  }],
} satisfies UserConfig;
