import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDocMarkdownExport,
  detectFileLanguage,
  highlightPluginCodeLines,
  parsePluginDoc,
  searchPluginDocs,
} from './plugin_docs_content';

const gettingStartedSource = readFileSync(
  resolve(process.cwd(), '../docs/desktop/plugin-development/GETTING_STARTED.md'),
  'utf8'
);
const developmentSource = readFileSync(
  resolve(process.cwd(), '../docs/desktop/plugin-development/DEVELOPMENT.md'),
  'utf8'
);
const referenceSource = readFileSync(
  resolve(process.cwd(), '../docs/desktop/plugin-development/API_REFERENCE.md'),
  'utf8'
);
const fullGuideSource = readFileSync(
  resolve(process.cwd(), '../docs/desktop/plugin-development/FULL_GUIDE.md'),
  'utf8'
);
const exampleSource = readFileSync(
  resolve(process.cwd(), '../examples/hello-plugin/README.md'),
  'utf8'
);

const routerSource = readFileSync(resolve(process.cwd(), 'src/windows/main/routes/router.ts'), 'utf8');
const docsPageSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Plugins/PluginDevelopmentDocs.vue'),
  'utf8'
);
const docsStyleSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Plugins/plugin_development_docs.scss'),
  'utf8'
);
const demoPageSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Plugins/PluginDemoProject.vue'),
  'utf8'
);
const demoStyleSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Plugins/plugin_demo_project.scss'),
  'utf8'
);

const parsedDocs = [
  parsePluginDoc({
    id: 'start',
    label: '入门指南',
    badge: 'Quick Start',
    description: '入门说明',
    source: gettingStartedSource,
  }),
  parsePluginDoc({
    id: 'development',
    label: '开发流程',
    badge: 'Workflow',
    description: '开发说明',
    source: developmentSource,
  }),
  parsePluginDoc({
    id: 'reference',
    label: 'API 参考',
    badge: 'SDK & UI',
    description: '参考说明',
    source: referenceSource,
  }),
  parsePluginDoc({
    id: 'complete',
    label: '完整指南',
    badge: 'Full Guide',
    description: '完整说明',
    source: fullGuideSource,
  }),
  parsePluginDoc({
    id: 'example',
    label: '示例项目',
    badge: 'Hello Plugin',
    description: '示例说明',
    source: exampleSource,
  }),
];

describe('PluginDevelopmentDocs parsing, highlighting, and style contracts', () => {
  it('keeps the first build and Hello permissions aligned with the example', () => {
    const manifest = JSON.parse(readFileSync(
      resolve(process.cwd(), '../examples/hello-plugin/guyantools.plugin.json'), 'utf8'
    ));
    for (const source of [gettingStartedSource, fullGuideSource, exampleSource]) {
      const steps = ['plugin-sdk', 'plugin-vite', 'plugin-cli'].map(name =>
        source.indexOf(`pnpm --dir packages/${name} run build`)
      );
      expect(steps[0]).toBeGreaterThan(-1);
      expect(steps[1]).toBeGreaterThan(steps[0]);
      expect(steps[2]).toBeGreaterThan(steps[1]);
    }
    for (const permission of manifest.permissions) {
      expect(gettingStartedSource).toContain(permission);
      expect(developmentSource).toContain(permission);
    }
    expect(demoPageSource).toContain('src/env.d.ts?raw');
    expect(demoPageSource).toContain('tsconfig.json?raw');
    expect(fullGuideSource).not.toContain('guyan-tools.plugin.json');
  });

  it('includes desktop component examples and a searchable sampling permission', () => {
    const source = readFileSync(
      resolve(process.cwd(), '../docs/desktop/DesktopComponents/plugin-api.md'),
      'utf8'
    );
    const doc = parsePluginDoc({
      id: 'desktop-widgets',
      label: '桌面组件',
      badge: 'Desktop',
      description: '桌面扩展',
      source,
    });
    expect(docsPageSource).toContain('DesktopComponents/plugin-api.md?raw');
    expect(docsPageSource).toContain('source: desktopWidgetsSource');
    for (const term of [
      'desktopWidgets', 'getResourceUsage', 'system.metrics.read', 'desktop-lyrics',
      'api.desktop.publish', 'desktop.instances.manage', 'desktop.instance', 'Wallpaper Engine',
    ])
      expect(searchPluginDocs([doc], term).length, term).toBeGreaterThan(0);
  });

  it('includes a searchable Rust workflow with standalone project commands', () => {
    const source = readFileSync(resolve(process.cwd(), '../docs/desktop/plugin-development/RUST.md'), 'utf8');
    const doc = parsePluginDoc({ id: 'rust', label: 'Rust 原生插件', badge: 'Rust CLI', description: 'Rust', source });
    expect(docsPageSource).toContain('RUST.md?raw');
    expect(docsPageSource).toContain('source: rustSource');
    expect(doc.sections.length).toBeGreaterThanOrEqual(8);
    expect(searchPluginDocs([doc], 'native dev').length).toBeGreaterThan(0);
    expect(source).toContain('native publish --dry-run --root ../desk-counter');
    expect(detectFileLanguage('src/main.rs').label).toBe('Rust');
  });

  it('indexes marketplace publishing, install verification and migration instructions', () => {
    const source = readFileSync(
      resolve(process.cwd(), '../docs/desktop/plugin-development/MARKETPLACE.md'),
      'utf8'
    );
    const doc = parsePluginDoc({
      id: 'marketplace',
      label: '市场发布与安装',
      badge: 'Marketplace',
      description: '目录',
      source,
    });
    expect(docsPageSource).toContain('MARKETPLACE.md?raw');
    expect(docsPageSource).toContain('source: marketplaceSource');
    for (const term of ['marketplace:publish', 'marketplace:verify', '切换来源', 'Ed25519'])
      expect(searchPluginDocs([doc], term).length, term).toBeGreaterThan(0);
  });

  it('parses the Web plugin guides into structured sections, code frames, and tables', () => {
    const startDoc = parsedDocs[0];
    const referenceDoc = parsedDocs[2];
    const fullGuideDoc = parsedDocs[3];
    const exampleDoc = parsedDocs[4];

    expect(startDoc.title).toBe('插件开发入门');
    expect(startDoc.sections.length).toBeGreaterThanOrEqual(5);
    expect(startDoc.readingMinutes).toBeGreaterThanOrEqual(1);

    const primitiveSection = referenceDoc.sections.find((s) => s.title.includes('宿主原语'));
    expect(primitiveSection).toBeDefined();
    expect(primitiveSection?.blocks.some((b) => b.kind === 'table')).toBe(true);

    const structureSection = fullGuideDoc.sections.find((s) => s.title.includes('项目结构'));
    expect(structureSection?.blocks.some((b) => b.kind === 'code' && b.lang === 'text')).toBe(true);

    const headings = Array.from(exampleSource.matchAll(/^## (.+)$/gm), match => match[1].trim());
    expect(exampleDoc.sections.map(section => section.title)).toEqual(headings);
    expect(exampleDoc.introBlocks.some((b) => b.kind === 'code' && b.lang === 'shell')).toBe(true);
  });

  it('highlights TypeScript, JSON, Shell, and file trees safely without raw HTML injection', () => {
    const tsLines = highlightPluginCodeLines(
      `const result = await window.pluginAPI.commands.execute('demo');\n<script>alert(1)</script>`,
      'ts'
    );
    expect(tsLines[0]).toContain('pd-tok--keyword');
    expect(tsLines[0]).toContain('pd-tok--string');
    expect(tsLines[1]).toContain('&lt;script');
    expect(tsLines[1]).not.toContain('<script>');

    const jsonLines = highlightPluginCodeLines(`{ "schemaVersion": "1.1", "enabled": true }`, 'json');
    expect(jsonLines[0]).toContain('pd-tok--attr');
    expect(jsonLines[0]).toContain('pd-tok--string');
    expect(jsonLines[0]).toContain('pd-tok--keyword');

    const shellLines = highlightPluginCodeLines(`pnpm run publish --dry-run # test`, 'powershell');
    expect(shellLines[0]).toContain('pd-tok--keyword');
    expect(shellLines[0]).toContain('pd-tok--attr');
    expect(shellLines[0]).toContain('pd-tok--comment');

    const treeLines = highlightPluginCodeLines(`├── src/ # source`, 'text');
    expect(treeLines[0]).toContain('pd-tok--muted');
    expect(treeLines[0]).toContain('pd-tok--tag');
    expect(treeLines[0]).toContain('pd-tok--comment');
  });

  it('detects demo source languages, searches across docs, and exports markdown', () => {
    expect(detectFileLanguage('guyantools.plugin.json')).toMatchObject({
      lang: 'json',
      shortTag: 'JSON',
    });
    expect(detectFileLanguage('src/ui/App.vue')).toMatchObject({ lang: 'vue', shortTag: 'VUE' });
    expect(detectFileLanguage('src/worker.ts')).toMatchObject({ lang: 'ts', shortTag: 'TS' });

    const hits = searchPluginDocs(parsedDocs, 'network.fetch');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.some((hit) => hit.doc.id === 'reference')).toBe(true);
    expect(hits.some((hit) => hit.doc.id === 'example')).toBe(true);

    const exported = buildDocMarkdownExport(parsedDocs[0]);
    expect(exported).toContain('# 插件开发入门');
    expect(exported).toContain('## 开发前准备');
  });

  it('keeps PluginDevelopmentDocs mounted under a shared viewKey and customizes Stencil components', () => {
    const nativeButtonTag = '<' + 'button';
    expect(routerSource).toContain("viewKey: '/plugins/docs'");
    expect(docsPageSource).toContain('void router.replace({');
    expect(docsPageSource).toContain('viewport.scrollTop >= maxScroll - 24');
    expect(docsPageSource).not.toContain(nativeButtonTag);
    expect(docsStyleSource).toContain(':global(html.dark .plugin-docs)');
    expect(docsStyleSource).toContain('.plugin-docs__search::part(base)');
    expect(docsStyleSource).toContain('.plugin-docs__doc-btn::part(base)');
    expect(docsStyleSource).toContain('.plugin-docs__toc-link::part(base)');
    expect(docsStyleSource).toContain('.plugin-docs__toc-tool-btn::part(base)');
    expect(docsStyleSource).toContain('.plugin-docs__header-btn::part(base)');
    expect(docsStyleSource).not.toMatch(/font(?:-size)?:\s*(?:9|10|11)px/);
  });

  it('upgrades PluginDemoProject to shared design tokens, UiButton/UiScrollbar, and dark mode', () => {
    const nativeButtonTag = '<' + 'button';
    expect(demoPageSource).not.toContain(nativeButtonTag);
    expect(demoPageSource).toContain('highlightPluginCodeLines');
    expect(demoPageSource).toContain('detectFileLanguage');
    expect(demoPageSource).toContain('remoteWidgetSession');
    expect(demoPageSource).toContain('mountRemotePage');
    expect(demoPageSource).not.toContain('window.pluginHostApi.mountPage');
    expect(demoPageSource).not.toContain('window.pluginHostApi?.unmountPage');
    expect(demoStyleSource).toContain(':global(html.dark .plugin-demo)');
    expect(demoStyleSource).toContain('.plugin-demo__file-btn::part(base)');
    expect(demoStyleSource).toContain('.plugin-demo__run-btn::part(base)');
    expect(demoStyleSource).toContain('min-height: 36px;');
    expect(demoStyleSource).not.toContain('--ui-surface-page');
    expect(demoStyleSource).not.toContain('--app-code-font-family');
    expect(demoStyleSource).not.toMatch(/font(?:-size)?:\s*(?:9|10|11)px/);
  });
});
