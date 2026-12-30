import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(process.cwd(), 'src/windows/main/pages/Home/home.scss'), 'utf8');

describe('home surface controls', () => {
  it('delegates controls to the global surface palette', () => {
    expect(source).not.toContain('--home-acrylic-control-bg');
    expect(source).toContain('.category-item');
    expect(source).toContain('.dialog-footer');
    expect(source).toContain('var(--ui-button-ghost-hover-bg)');
    expect(source).toContain('var(--ui-select-bg)');
  });
});
