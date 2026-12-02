import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const componentPath = resolve(
  process.cwd(),
  'src/windows/main/widgets/home/renderers/BuiltinTodoWidget.vue'
);

describe('todo widget quick-add layout', () => {
  it('makes only the standalone add-task button fill the available row', () => {
    const source = readFileSync(componentPath, 'utf8');
    const standaloneRule = source.match(
      /:is\(gt-button\)\.todo-widget__add-btn:not\(\.todo-widget__add-btn--confirm\)\s*\{([^}]*)\}/
    )?.[1];

    expect(standaloneRule).toContain('width: 100%');
    expect(standaloneRule).toContain('flex: 1 1 auto');
    expect(source).toContain('todo-widget__add-btn--confirm');
  });
});
