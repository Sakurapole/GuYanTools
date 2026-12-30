import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

// Forge starts the five watchers in separate processes and clears .vite before each launch.
export function startupTiming(target: string): Plugin | false {
  if (!process.env.GUYANTOOLS_DEV_START) return false;
  const started = performance.now();
  let recorded = false;
  function finish() {
    if (recorded) return;
    recorded = true;
    const elapsed = performance.now() - started;
    try {
      const dir = path.join(import.meta.dirname, '.vite', 'startup');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, target), String(elapsed));
    } catch (error) {
      console.warn('[startup] 无法记录 Vite 耗时', target, error);
    }
  }
  return {
    name: 'guyantools-startup-timing',
    configureServer(server) {
      server.httpServer?.once('listening', finish);
    },
    writeBundle: finish,
  };
}
