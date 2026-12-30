import { baseParse, NodeTypes } from '@vue/compiler-dom';
import { parse } from '@vue/compiler-sfc';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const desktopRoot = process.cwd();
const pagePath = resolve(desktopRoot, 'src/windows/main/pages/UiMigrationComparison.vue');
const pageSource = readFileSync(pagePath, 'utf8').replace(/\s+/g, ' ');
const catalogSource = pageSource.match(/const componentCatalog[^=]+=\s*\[([\s\S]*?)\];/)?.[1] ?? '';
const componentCatalog = Array.from(catalogSource.matchAll(/\{([^{}]*)\}/g), ([, entry]) =>
  Object.fromEntries(
    Array.from(entry.matchAll(/(\w+):\s*'([^']*)'/g), ([, key, value]) => [key, value])
  )
);

describe('UI migration comparison page', () => {
  it('starts tree samples with no selected child row', () => {
    expect(pageSource).toContain("const adapterSelectedTreeId = ref('')");
    expect(pageSource).toContain("const stencilSelectedTreeId = ref('')");
  });

  it('registers a development-only route and renders a dual implementation workspace', () => {
    const routerSource = readFileSync(
      resolve(desktopRoot, 'src/windows/main/routes/router.ts'),
      'utf8'
    );
    const viteSource = readFileSync(resolve(desktopRoot, 'vite.renderer.config.mts'), 'utf8');

    expect(existsSync(pagePath)).toBe(true);
    expect(routerSource).toContain("path: '/devtools/ui-migration'");
    expect(viteSource).toContain("tag.startsWith('gt-')");

    expect(pageSource).toContain('Vue 适配器');
    expect(pageSource).toContain('Custom Element');
    expect(pageSource).not.toContain('原有 Vue');
    expect(pageSource).not.toContain('Vue Legacy');
    expect(pageSource).toContain("status: 'migrated'");
  });

  it('keeps the first migration component catalog and local Stencil registration together', () => {
    expect(existsSync(pagePath)).toBe(true);

    for (const componentId of [
      'button',
      'icon-button',
      'card',
      'field',
      'input',
      'textarea',
      'checkbox',
      'radio',
      'switch',
      'tabs',
      'empty-state',
      'state-card',
      'dialog',
      'select',
      'date-picker',
      'time-picker',
      'date-time-picker',
    ]) {
      expect(pageSource).toContain(`id: '${componentId}'`);
    }

    expect(pageSource).toContain('defineCustomElements()');
    expect(pageSource).toContain('selectedComponent.id');
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({ id: 'button', label: 'Button', group: '基础', status: 'migrated' })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({
        id: 'icon-button',
        label: 'IconButton',
        group: '基础',
        status: 'migrated',
      })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({ id: 'card', label: 'Card', group: '基础', status: 'migrated' })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({ id: 'field', label: 'Field', group: '表单', status: 'migrated' })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({ id: 'input', label: 'Input', group: '表单', status: 'migrated' })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({
        id: 'textarea',
        label: 'Textarea',
        group: '表单',
        status: 'migrated',
      })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({
        id: 'checkbox',
        label: 'Checkbox',
        group: '表单',
        status: 'migrated',
      })
    );
    expect(pageSource).toContain("const adapterTextarea = ref('对齐多行输入。')");
    expect(pageSource).toContain("const stencilTextarea = ref('对齐多行输入。')");
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({ id: 'dialog', label: 'Dialog', group: '基础', status: 'migrated' })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({ id: 'select', label: 'Select', group: '表单', status: 'migrated' })
    );
    expect(pageSource).toContain('<UiSelect v-model="adapterSelect"');
    expect(pageSource).toContain('<gt-select :value="stencilSelect"');
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({
        id: 'date-picker',
        label: 'DatePicker',
        group: '表单',
        status: 'migrated',
      })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({
        id: 'time-picker',
        label: 'TimePicker',
        group: '表单',
        status: 'migrated',
      })
    );
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({
        id: 'date-time-picker',
        label: 'DateTimePicker',
        group: '表单',
        status: 'migrated',
      })
    );
    expect(pageSource).toContain('<UiDatePicker v-model="adapterDate"');
    expect(pageSource).toContain('<gt-date-picker :value="stencilDate"');
    expect(pageSource).toContain('<UiTimePicker v-model="adapterTime"');
    expect(pageSource).toContain('<gt-time-picker :value="stencilTime"');
    expect(pageSource).toContain('<UiDateTimePicker v-model="adapterDateTime"');
    expect(pageSource).toContain('<gt-date-time-picker :value="stencilDateTime"');
    expect(pageSource).toContain('<UiDialog');
    expect(pageSource).toContain('<gt-dialog');
    expect(pageSource).toContain('@gt-open-change="handleStencilDialogChange"');
    expect(pageSource).toContain('<div slot="header" class="ui-migration-dialog__header">');
    expect(pageSource).toContain('<div slot="footer" class="ui-migration-dialog__footer">');
  });

  it('gives every migrated component a real native sample and keeps host composition explicit', () => {
    const template = parse(readFileSync(pagePath, 'utf8')).descriptor.template;
    const ast = baseParse(template?.content ?? '');
    const branches = new Map<string, Array<ReturnType<typeof baseParse>['children']>>();
    function collect(node: typeof ast | (typeof ast.children)[number]): void {
      if (node.type === NodeTypes.ELEMENT && node.tag === 'template') {
        const condition = node.props.find(
          (prop) => prop.type === NodeTypes.DIRECTIVE && ['if', 'else-if'].includes(prop.name)
        );
        if (
          condition?.type === NodeTypes.DIRECTIVE &&
          condition.exp?.type === NodeTypes.SIMPLE_EXPRESSION
        ) {
          const id = condition.exp.content.match(/^selectedComponent.id === '([^']+)'$/)?.[1];
          if (id) branches.set(id, [...(branches.get(id) ?? []), node.children]);
        }
      }
      if (node.type === NodeTypes.ELEMENT || node.type === NodeTypes.ROOT)
        node.children.forEach(collect);
    }
    collect(ast);
    function containsTag(nodes: typeof ast.children, tag: string): boolean {
      return nodes.some(
        (node) =>
          node.type === NodeTypes.ELEMENT && (node.tag === tag || containsTag(node.children, tag))
      );
    }
    const coreTags = readdirSync(resolve(desktopRoot, '../packages/ui-core/src/components'), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('gt-'))
      .map((entry) => entry.name.slice(3));
    const registry = JSON.parse(
      readFileSync(resolve(desktopRoot, 'src/windows/main/components/ui/migration-status.json'), 'utf8')
    ) as Record<string, { kind: string; tag?: string }>;
    const migrated = Object.values(registry)
      .filter((entry) => entry.kind === 'stencil')
      .map((entry) => entry.tag!.slice(3));
    for (const id of migrated) expect(coreTags).toContain(id);
    expect(
      componentCatalog
        .filter((entry) => entry.status === 'migrated')
        .map((entry) => entry.id)
        .sort()
    ).toEqual(migrated.sort());
    for (const entry of componentCatalog.filter((entry) => entry.status === 'migrated')) {
      const samples = branches.get(entry.id) ?? [];
      expect(samples, entry.id).toHaveLength(2);
      if (entry.id === 'dialog' || entry.id === 'drawer') {
        expect(containsTag(ast.children, 'gt-' + entry.id), entry.id).toBe(true);
        expect(containsTag(samples[1], 'gt-button'), entry.id).toBe(true);
      } else expect(containsTag(samples[1], 'gt-' + entry.id), entry.id).toBe(true);
    }
    expect(componentCatalog).toContainEqual(
      expect.objectContaining({ id: 'personalization-config', status: 'composition' })
    );
    expect(branches.get('personalization-config')).toHaveLength(2);
    expect(pageSource).toContain('没有对应的通用 gt-personalization-config');
    expect(pageSource).not.toContain('<gt-personalization-config');
    expect(pageSource).toContain("{ key: 'one', label: '项目一' }");
    expect(pageSource).toContain(':items.prop="transferItems"');
    expect(pageSource).toContain('<UiFontPicker');
    expect(pageSource).toContain('<gt-font-picker');
  });

  it('exposes the page through the development bottom-bar defaults', () => {
    const appConfigSource = readFileSync(
      resolve(desktopRoot, 'src/contracts/app_config.ts'),
      'utf8'
    );

    expect(appConfigSource).toContain("| 'ui-migration'");
    const tabs = readFileSync(resolve(desktopRoot, 'src/windows/main/stores/bar_store.ts'), 'utf8');
    expect(tabs).toMatch(/APP_INTERNAL_FUNCTIONS\.filter\([\s\S]*?!item\.devOnly \|\| import\.meta\.env\.DEV/);
    expect(appConfigSource).toMatch(
      /id: 'ui-migration',[\s\S]*?route: '\/devtools\/ui-migration',[\s\S]*?devOnly: true/
    );
  });

  it('uses the same constrained stage width for both Field implementations', () => {
    expect(pageSource).toContain(
      '.ui-migration-page__stage > :is(gt-field), .ui-migration-page__stage > gt-field'
    );
    expect(pageSource).toContain('width: min(100%, 380px);');
  });
});
