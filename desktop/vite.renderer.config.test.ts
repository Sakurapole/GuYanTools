// @vitest-environment node
import { describe, expect, it } from 'vitest';
import config from './vite.renderer.config';

describe('renderer React dependency resolution', () => {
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
});
