import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const componentPath = resolve(process.cwd(), 'src/windows/main/components/CompArea/CompArea.vue');

describe('home grid viewport resizing', () => {
  it('observes the actual scroll viewport and disconnects on unmount', () => {
    const source = readFileSync(componentPath, 'utf8');

    expect(source).toContain('new ResizeObserver(');
    expect(source).toMatch(/viewportResizeObserver\?\.observe\(compAreaViewport\.value\)/);
    expect(source).toContain('viewportResizeObserver?.disconnect();');
    expect(source).toContain('updateUnitSize(');
    expect(source).toContain('refreshScrollbar();');
  });
});
