import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const pageSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/KnowledgePage.vue'),
  'utf8'
);

describe('knowledge empty state layout', () => {
  it('centers the no-tab state across the entire workspace', () => {
    expect(pageSource).toContain("'knowledge-workspace--empty': !knowledgeTabs.length");
    const emptyWorkspaceStyles = pageSource.slice(
      pageSource.indexOf('.knowledge-workspace--empty {'),
      pageSource.indexOf('.knowledge-tabs {')
    );
    expect(emptyWorkspaceStyles).toContain('grid-template-rows: minmax(0, 1fr);');

    const stateStyles = pageSource.slice(
      pageSource.indexOf('.knowledge-state {'),
      pageSource.indexOf('.knowledge-state__actions')
    );
    expect(stateStyles).toContain('align-items: center;');
    expect(stateStyles).toContain('justify-content: center;');
  });
});
