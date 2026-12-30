import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const cssVarsPath = resolve(__dirname, '../../assets/cssvars.scss');
const topbarPath = resolve(__dirname, 'topbar.vue');

describe('topbar layout', () => {
  it('uses a compact 40px topbar with consistently sized window controls', () => {
    const cssVars = readFileSync(cssVarsPath, 'utf8');
    const topbar = readFileSync(topbarPath, 'utf8');

    expect(cssVars).toMatch(/\$topbar-height:\s*40px;/);
    expect(topbar).not.toMatch(/<svg width="(?:22|24|26|28)" height="(?:22|24|26|28)"/);
    expect(topbar).toContain('<svg width="20" height="20" viewBox="0 0 24 24"');
  });

  it('uses a simple list glyph for the task manager', () => {
    const topbar = readFileSync(topbarPath, 'utf8');
    const taskManagerButton = topbar.match(/class="task-manager-btn"[\s\S]*?<\/UiIconButton>/)?.[0];

    expect(taskManagerButton).toBeDefined();
    expect(taskManagerButton).toContain('M9 6h11M9 12h11M9 18h11');
    expect(taskManagerButton).not.toContain('<rect');
  });

  it('gates the main inspector button behind dev-only state with a 20px icon', () => {
    const topbar = readFileSync(topbarPath, 'utf8');
    const inspectorButton = topbar.match(
      /<UiIconButton[\s\S]*?class="main-inspector-btn"[\s\S]*?<\/UiIconButton>/
    )?.[0];

    expect(inspectorButton).toBeDefined();
    expect(inspectorButton).toContain('v-if="showMainInspectorButton"');
    expect(inspectorButton).toContain('<svg width="20" height="20" viewBox="0 0 24 24"');
    expect(topbar).toContain('const isDevMode = import.meta.env.DEV;');
  });
});
