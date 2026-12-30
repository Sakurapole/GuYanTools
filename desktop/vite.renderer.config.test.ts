// @vitest-environment node
import dns from 'node:dns';
import path from 'node:path';
import { createFilter } from 'vite';
import { describe, expect, it } from 'vitest';
import config from './vite.renderer.config.mts';

describe('renderer Vite configuration', () => {
  it('dedupes React so tldraw overlays share the renderer React runtime', () => {
    const resolve = config.resolve as { alias?: Record<string, string>; dedupe?: string[] };
    const optimizeDeps = config.optimizeDeps as { include?: string[] };

    expect(resolve.dedupe).toEqual(expect.arrayContaining(['react', 'react-dom']));
    expect(resolve.alias?.react?.replaceAll('\\', '/')).toContain('/node_modules/react');
    expect(resolve.alias?.['react-dom']?.replaceAll('\\', '/')).toContain(
      '/node_modules/react-dom'
    );
    expect(optimizeDeps.include).toEqual(
      expect.arrayContaining(['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'])
    );
  });

  it('uses ipv4first DNS ordering while keeping the localhost:22001 dev origin', () => {
    expect(dns.getDefaultResultOrder()).toBe('ipv4first');
    expect(config.server).toMatchObject({ host: 'localhost', port: 22001 });
  });

  it('skips generated desktop trees while watching source and shared packages', () => {
    const ignored = config.server?.watch?.ignored as string[] | undefined;
    const watched = createFilter(undefined, ignored, { resolve: false });
    const file = (relative: string) => path.resolve(import.meta.dirname, relative);

    for (const dir of ['.cache', 'output', 'out', 'dist', 'tmp']) {
      expect(watched(file(`${dir}/fixture/.vite/renderer/index.html`))).toBe(false);
    }
    expect(watched(file('src/windows/main/main.ts'))).toBe(true);
    expect(watched(file('src/output/view.vue'))).toBe(true);
    expect(watched(file('../packages/ui-core/dist/index.js'))).toBe(true);
  });
});
