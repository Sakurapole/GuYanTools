import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('task switcher stage manager hit targets', () => {
  it('keeps rail cards tilted while preserving their pointer hit target', () => {
    const source = readFileSync(resolve(__dirname, 'task_switcher.scss'), 'utf8');
    expect(source).toContain('.task-switcher__rail .task-switcher__card');
    expect(source).toContain(
      'transform: rotateY(var(--task-rail-tilt)) translateZ(var(--task-depth, 0px))'
    );
    expect(source).toContain('transform-origin: center top;');
    expect(source).toContain('pointer-events: auto;');
    expect(source).toContain('z-index: 2;');
  });
});
