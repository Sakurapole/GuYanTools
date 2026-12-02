// @vitest-environment node
import { describe, expect, it } from 'vitest';
import config from './vite.config';

describe('React client directive handling', () => {
  const plugin = config.plugins?.find(
    (entry) => typeof entry === 'object' && entry.name === 'preserve-react-client-directive'
  );

  it('removes the generated module directive before Rollup bundles it', () => {
    expect(plugin).toBeDefined();
    if (!plugin || typeof plugin === 'string' || typeof plugin === 'function') return;

    const code = plugin.transform?.call(
      {} as never,
      '"use client";\nexport const Component = 1;',
      'D:/repo/packages/plugin-ui/src/generated/react/components.ts'
    );

    expect(code).toBe('export const Component = 1;');
  });

  it('keeps the client directive on the published React entry', () => {
    expect(plugin).toBeDefined();
    if (!plugin || typeof plugin === 'string' || typeof plugin === 'function') return;

    const result = plugin.renderChunk?.call(
      {} as never,
      'export const Component = 1;',
      { name: 'react' } as never
    );

    expect(result).toContain('"use client";');
  });
});
