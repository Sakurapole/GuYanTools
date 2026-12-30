import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const appSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/KnowledgeTldrawApp.tsx'),
  'utf8'
);
const styleSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/components/KnowledgeTldrawCanvas.vue'),
  'utf8'
);
const scrollbarSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_scrollbar.tsx'),
  'utf8'
);

describe('knowledge canvas platform integration', () => {
  it('uses the existing web component scrollbar for canvas panels', () => {
    expect(scrollbarSource).toContain('defineCustomElements');
    expect(scrollbarSource).toContain("'gt-scrollbar'");
    expect(appSource).toContain('knowledge-tldraw-scrollbar');
    expect(styleSource).toContain('::part(content)');
    expect(styleSource).toContain('overflow: hidden;');
  });

  it('allows the left tool list to fill the sidebar height', () => {
    expect(styleSource).toMatch(/\.knowledge-tldraw-sidebar__content\)\s*\{[^}]*flex:\s*1 1 auto;/);
    expect(styleSource).toContain('flex: 1 1 0;');
  });

  it('uses the shared web component scrollbar inside custom content blocks', () => {
    const shapeSource = readFileSync(
      resolve(
        process.cwd(),
        'src/windows/main/pages/Knowledge/tldraw/knowledge_content_shapes.tsx'
      ),
      'utf8'
    );
    expect(shapeSource).toContain('KnowledgeCanvasScrollbar');
    expect(shapeSource).toContain('knowledge-tldraw-content-scrollbar');
    expect(shapeSource).toContain('knowledge-tldraw-content-scrollbar--editor');
  });

  it('persists user-defined titles for Markdown, code, and rich text blocks', () => {
    const shapeSource = readFileSync(
      resolve(
        process.cwd(),
        'src/windows/main/pages/Knowledge/tldraw/knowledge_content_shapes.tsx'
      ),
      'utf8'
    );
    const codecSource = readFileSync(
      resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_tldraw_codec.ts'),
      'utf8'
    );
    expect(shapeSource).toContain('title: T.string');
    expect(shapeSource).toContain('KnowledgeContentTitle');
    expect(codecSource).toContain("title: 'Markdown'");
    expect(codecSource).toContain("title: '代码块'");
    expect(codecSource).toContain("title: '富文本'");
  });

  it('bridges application theme tokens into the tldraw canvas', () => {
    expect(styleSource).toContain('--tl-color-background: var(--background-color');
    expect(styleSource).toContain('--tl-color-panel: var(--ui-surface-panel');
    expect(styleSource).toContain('--tl-color-text: var(--ui-text-primary');
  });

  it('hides the tldraw offline indicator and blends dock toggles into the dock surface', () => {
    const toggleSource = readFileSync(
      resolve(
        process.cwd(),
        'src/windows/main/pages/Knowledge/tldraw/knowledge_canvas_dock_toggle.tsx'
      ),
      'utf8'
    );
    expect(styleSource).toContain('.tlui-offline-indicator');
    expect(styleSource).toContain('display: none !important;');
    expect(toggleSource).toContain("'gt-icon-button'");
    expect(styleSource).toContain('background: transparent;');
    expect(styleSource).toContain('var(--ui-icon-button-hover-bg)');
    expect(styleSource).toContain('backdrop-filter: var(--ui-acrylic-filter);');
  });

  it('passes the configured tldraw license key from settings instead of hardcoding it', () => {
    const settingsSource = readFileSync(
      resolve(process.cwd(), 'src/windows/main/pages/Settings.vue'),
      'utf8'
    );
    expect(appSource).not.toContain('const KNOWLEDGE_TLDRAW_LICENSE_KEY =');
    expect(appSource).toContain('licenseKey?: string;');
    expect(appSource).toContain('licenseKey={licenseKey?.trim() || undefined}');
    expect(styleSource).toContain('appConfigStore.config.features.knowledge.tldrawLicenseKey');
    expect(styleSource).toContain('licenseKey: tldrawLicenseKey.value');
    expect(settingsSource).toContain('tldrawLicenseKey');
    expect(settingsSource).toContain('commitKnowledgeTldrawLicenseKey');
  });
});
