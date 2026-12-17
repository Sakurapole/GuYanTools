import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPONENT_CATALOG, resolveCatalogEntry } from './component_library_catalog';
import {
  createUsageCode,
  extractPlaygroundControls,
  highlightCodeLines,
  parseComponentApis,
  splitTypeTokens,
} from './component_library_docs';

const apiDocSource = readFileSync(
  resolve(process.cwd(), '../docs/desktop/UI_COMPONENT_API.md'),
  'utf8'
);
const appSource = readFileSync(resolve(process.cwd(), 'src/windows/main/App.vue'), 'utf8');
const routerSource = readFileSync(resolve(process.cwd(), 'src/windows/main/routes/router.ts'), 'utf8');
const pageSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/ComponentLibrary.vue'),
  'utf8'
);
const styleSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/component_library.scss'),
  'utf8'
);

describe('ComponentLibrary fixed-sidebar routing and style contracts', () => {
  it('keeps ComponentLibrary mounted under a shared viewKey instead of switching pages per item', () => {
    expect(routerSource).toContain("viewKey: '/components'");
    expect(appSource).toContain(':key="resolveRouteViewKey(route)"');
    expect(appSource).toContain('const isSameViewShell = toViewKey === fromViewKey;');
    expect(pageSource).not.toContain('router.push({\n    path: `/components/');
    expect(pageSource).toContain('void router.replace({');
    expect(pageSource).toContain("contentScrollbar.value?.scrollTo({ top: 0, behavior: 'auto' })");
  });

  it('assigns preview layouts for every catalog entry and fixes gt-popup-surface stateToggle', () => {
    expect(COMPONENT_CATALOG.length).toBeGreaterThanOrEqual(35);
    for (const entry of COMPONENT_CATALOG) {
      expect(entry.demo.layout).toBeTruthy();
    }
    const popup = resolveCatalogEntry('popup-surface');
    expect(popup.tag).toBe('gt-popup-surface');
    expect(popup.demo.stateToggle).toBe('modelValue');
    expect(popup.demo.props.modelValue).toBe(false);
    expect(resolveCatalogEntry('non-existent').tag).toBe('gt-button');
  });

  it('extracts interactive playground controls and updates generated code with live props', () => {
    const apiMap = parseComponentApis(apiDocSource);
    const buttonEntry = resolveCatalogEntry('gt-button');
    const buttonApi = apiMap.get('gt-button')!;
    const controls = extractPlaygroundControls(buttonApi, buttonEntry.demo.props);

    expect(controls.some((control) => control.kind === 'enum' && control.name === 'variant')).toBe(true);
    expect(controls.some((control) => control.kind === 'enum' && control.name === 'size')).toBe(true);
    expect(controls.some((control) => control.kind === 'boolean' && control.name === 'disabled')).toBe(
      true
    );

    const liveCode = createUsageCode(buttonEntry, 'vue', buttonApi, {
      ...buttonEntry.demo.props,
      variant: 'danger',
      disabled: true,
    });
    expect(liveCode).toContain('"variant": "danger"');
    expect(liveCode).toContain('"disabled": true');
  });

  it('safely highlights code lines and splits union type tokens', () => {
    const lines = highlightCodeLines(
      `import { GtButton } from '@guyantools/plugin-ui/vue';\n<GtButton variant="primary" />`
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('cl-tok--keyword');
    expect(lines[0]).toContain('cl-tok--string');
    expect(lines[1]).toContain('&lt;GtButton');
    expect(lines[1]).not.toContain('<GtButton');
    expect(splitTypeTokens("'primary' | 'secondary' | 'ghost'")).toEqual([
      "'primary'",
      "'secondary'",
      "'ghost'",
    ]);
  });

  it('refines typography, customizes Stencil component parts, and supports dark theme tokens', () => {
    expect(styleSource).toContain(':global(html.dark .component-library)');
    expect(styleSource).toContain('.component-library__search::part(base)');
    expect(styleSource).toContain('.component-library__nav-item::part(base)');
    expect(styleSource).toContain('.component-library__version-tabs::part(tab)');
    expect(styleSource).toContain('var(--ui-font-size-display-md)');
    expect(styleSource).toContain('var(--ui-font-mono)');
    expect(styleSource).not.toMatch(/font(?:-size)?:\s*(?:9|10|11)px/);
    expect(pageSource).not.toContain('GUIYANTOOLS');
  });
});
