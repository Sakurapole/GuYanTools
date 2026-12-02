import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const appSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/KnowledgeTldrawApp.tsx'),
  'utf8'
);
const toggleSource = readFileSync(
  resolve(
    process.cwd(),
    'src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_dock_toggle.tsx'
  ),
  'utf8'
);
const styleSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/components/KnowledgeTldrawCanvas.vue'),
  'utf8'
);

describe('knowledge canvas dock behavior', () => {
  it('centers the native tldraw style panel in the right dock', () => {
    expect(styleSource).toContain('.knowledge-tldraw-style-dock__native');
    expect(styleSource).toContain('justify-content: center;');
    expect(styleSource).toContain('.knowledge-tldraw-style-dock__native .tlui-style-panel');
    expect(styleSource).toContain('margin: 0 auto;');
  });

  it('animates both dock widths and their contents', () => {
    expect(styleSource).toContain('.knowledge-tldraw-sidebar');
    expect(styleSource).toContain('.knowledge-tldraw-style-dock');
    expect(styleSource).toContain('width 0.22s ease');
    expect(styleSource).toContain('opacity: 0;');
    expect(appSource).toContain('knowledge-tldraw-sidebar--collapsed');
    expect(appSource).toContain('knowledge-tldraw-style-dock--collapsed');
  });

  it('uses gt-icon-button with centered SVG icons and surface-blended dock toggles', () => {
    expect(appSource).toContain('KnowledgeCanvasDockToggle');
    expect(appSource).not.toMatch(/['"]‹['"]|['"]›['"]/);
    expect(toggleSource).toContain("'gt-icon-button'");
    expect(toggleSource).toContain("variant: 'ghost'");
    expect(toggleSource).toContain('viewBox="0 0 16 16"');
    expect(toggleSource).toContain('fill="none"');

    const toggleBlock = styleSource.slice(
      styleSource.indexOf(':deep(.knowledge-tldraw-dock-toggle) {'),
      styleSource.indexOf(':deep(.knowledge-tldraw-style-dock) {')
    );
    expect(toggleBlock).toContain('background: transparent;');
    expect(toggleBlock).toContain('border: 0;');
    expect(toggleBlock).toContain('box-shadow: none;');
    expect(toggleBlock).toContain('::part(base)');
    expect(toggleBlock).toContain('::part(icon)');
    expect(toggleBlock).toContain('align-items: center;');
    expect(toggleBlock).toContain('justify-content: center;');
  });

  it('keeps tool-group content mounted for animated disclosure', () => {
    expect(appSource).toContain('knowledge-tldraw-tool-group__items--closed');
    expect(appSource).toContain('inert={!open}');
  });

  it('uses a meaningful SVG drag handle instead of placeholder text', () => {
    expect(appSource).toContain('knowledge-tldraw-tool-group__drag-handle');
    expect(appSource).toContain('viewBox="0 0 12 16"');
    expect(appSource).toContain('aria-hidden="true"');
    expect(appSource).not.toContain('"::",');
  });

  it('places color labels above shared color pickers with swatches and screen-picking support', () => {
    expect(appSource).toContain("createElement('gt-color-picker'");
    expect(appSource).toContain('KNOWLEDGE_STYLE_COLORS.map(([, value]) => value)');
    expect(appSource).toContain("addEventListener('gt-change'");
    expect(appSource).toContain("removeEventListener('gt-change'");
    expect(appSource).toContain('knowledge-tldraw-custom-style-row__label');
    expect(appSource).toContain('knowledge-tldraw-custom-style-row__picker');
    expect(styleSource).toContain('knowledge-tldraw-custom-style-row__label');
    expect(styleSource).toContain('knowledge-tldraw-custom-style-row__picker');
    expect(styleSource).toContain('::part(swatches)');
    expect(styleSource).toContain('::part(custom)');
  });

  it('uses a compact two-column layout action grid and gives custom styles more dock space', () => {
    const layoutStyles = styleSource.slice(
      styleSource.indexOf(':deep(.knowledge-tldraw-layout-dock) {'),
      styleSource.indexOf(':deep(.knowledge-tldraw-custom-style-dock) {')
    );
    const customStyles = styleSource.slice(
      styleSource.indexOf(':deep(.knowledge-tldraw-custom-style-dock) {'),
      styleSource.indexOf(':deep(.knowledge-tldraw-custom-style-scrollbar) {')
    );
    expect(layoutStyles).toContain('flex: 0 0 30%;');
    expect(styleSource).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(customStyles).toContain('flex: 0 0 50%;');
  });
});
