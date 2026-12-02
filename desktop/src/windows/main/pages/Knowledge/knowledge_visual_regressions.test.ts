import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const pageSource = readSource('src/windows/main/pages/Knowledge/KnowledgePage.vue');
const canvasStyleSource = readSource(
  'src/windows/main/pages/Knowledge/components/KnowledgeTldrawCanvas.vue'
);

describe('knowledge page visual regressions', () => {
  it('renders the image zoom control and bounds the image to the preview stage', () => {
    expect(pageSource.includes('knowledge-document-view__image-zoom')).toBe(true);
    expect(pageSource.includes('getKnowledgeImagePreviewSize')).toBe(true);
    expect(pageSource.includes('knowledge-document-view__image-stage')).toBe(true);
  });

  it('keeps the document preview inside the scrollbar viewport and away from the inspector', () => {
    const documentScrollbarStyles = pageSource.slice(
      pageSource.indexOf(
        ':is(.knowledge-document-view, .knowledge-document-view gt-scrollbar)::part(content)'
      ),
      pageSource.indexOf('.knowledge-document-view__hero')
    );
    const previewStyles = pageSource.slice(
      pageSource.indexOf('.knowledge-document-view__preview {'),
      pageSource.indexOf('.knowledge-document-view__frame-wrap,')
    );
    expect(documentScrollbarStyles).toContain('box-sizing: border-box;');
    expect(documentScrollbarStyles).toContain('min-width: 0;');
    expect(previewStyles).toContain('max-width: 100%;');
    expect(previewStyles).toContain('box-sizing: border-box;');
  });

  it('applies the active tab surface to the whole item and keeps its controls transparent', () => {
    expect(pageSource.includes('.knowledge-tabs__item--active')).toBe(true);
    expect(pageSource.includes('background: var(--ui-tabs-active-bg);')).toBe(true);
    expect(pageSource.includes('color: var(--ui-tabs-active-text);')).toBe(true);
    expect(pageSource.includes('.knowledge-tabs__activate::part(base)')).toBe(true);
    expect(pageSource.includes('.knowledge-tabs__close::part(base)')).toBe(true);
    expect(pageSource.includes('margin-right: 4px;')).toBe(true);
    expect(pageSource.includes('--knowledge-tab-radius')).toBe(true);
    expect(pageSource.includes('overflow: hidden;')).toBe(true);
  });

  it('uses the independent background fill for UML and decision shapes', () => {
    const decisionStyles = canvasStyleSource.slice(
      canvasStyleSource.indexOf(':deep(.knowledge-tldraw-shape--decision)')
    );
    expect(canvasStyleSource.includes('.knowledge-tldraw-shape--uml-class')).toBe(true);
    expect(decisionStyles.includes('background: var(--knowledge-shape-color, #2563eb);')).toBe(
      false
    );
    expect(
      canvasStyleSource.includes(
        'background: var(--knowledge-shape-fill, color-mix(in srgb, #2563eb 14%, var(--ui-surface-panel)));'
      )
    ).toBe(true);
  });

  it('pins knowledge library actions to the right edge of each option', () => {
    const normalizedPageSource = pageSource.replace(/\s+/g, ' ');
    expect(pageSource).toContain(':global(.knowledge-library-option)');
    expect(pageSource).toContain(':global(.knowledge-library-option__actions)');
    expect(pageSource).toContain('right: 0;');
    expect(normalizedPageSource).toContain(
      'style=" position: relative; display: flex; flex: 1 1 0;'
    );
    expect(normalizedPageSource).toContain('style=" display: inline-flex; flex: 0 0 16px;');
    expect(normalizedPageSource).toContain(
      'style=" position: absolute; top: 50%; right: 0; display: inline-flex;'
    );
  });
});
