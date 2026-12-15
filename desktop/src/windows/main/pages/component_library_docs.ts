import type {
  ComponentCatalogEntry,
  ComponentVersion,
  DemoNode,
} from './component_library_catalog';
import { componentExportName } from './component_library_catalog';

export interface ApiRow {
  kind: 'Prop' | 'Event' | 'Method';
  name: string;
  type: string;
  defaultValue: string;
  attribute: string;
}
export interface ParsedApi {
  rows: ApiRow[];
  slots: string[];
  parts: string[];
  variables: string[];
}

function stripCode(value: string): string {
  return value.trim().replace(/^`|`$/g, '').replaceAll('\\|', '|');
}
function readList(body: string, label: string): string[] {
  const match = new RegExp(`^${label}: (.*)\\.$`, 'm').exec(body);
  return !match || match[1] === 'none' ? [] : match[1].split(', ').map(stripCode).filter(Boolean);
}
export function parseComponentApis(source: string): Map<string, ParsedApi> {
  const result = new Map<string, ParsedApi>();
  const sections = source.split(/^## (gt-[a-z0-9-]+)\s*$/m).slice(1);
  for (let index = 0; index < sections.length; index += 2) {
    const tag = sections[index];
    const body = sections[index + 1] ?? '';
    const rows = body
      .split(/\r?\n/)
      .filter((line) => /^\| (Prop|Event|Method) \|/.test(line))
      .map((line) => {
        const cells = line
          .replaceAll('\\|', '\uE000')
          .split('|')
          .slice(1, -1)
          .map((cell) => stripCode(cell.replaceAll('\uE000', '|')));
        return {
          kind: cells[0] as ApiRow['kind'],
          name: cells[1] ?? '',
          type: cells[2] ?? '',
          defaultValue: cells[3] ?? '',
          attribute: cells[4] ?? '',
        };
      });
    result.set(tag, {
      rows,
      slots: readList(body, 'Slots'),
      parts: readList(body, 'Parts'),
      variables: readList(body, 'Variables'),
    });
  }
  return result;
}

function literal(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? 'undefined';
}
function kebab(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
function nodeHtml(node: DemoNode): string {
  const attrs = Object.entries(node.props ?? {})
    .filter(([, value]) => typeof value !== 'object')
    .map(([key, value]) => ` ${kebab(key)}="${escapeHtml(String(value))}"`)
    .join('');
  const slot = node.slot ? ` slot="${escapeHtml(node.slot)}"` : '';
  const children = `${node.text ? escapeHtml(node.text) : ''}${(node.children ?? []).map(nodeHtml).join('')}`;
  return `<${node.tag}${attrs}${slot}>${children}</${node.tag}>`;
}
function nodeFramework(node: DemoNode, framework: 'vue' | 'react', indent: number): string {
  const space = ' '.repeat(indent);
  const tag = node.tag.startsWith('gt-') ? componentExportName(node.tag) : node.tag;
  const attrs = Object.entries(node.props ?? {}).map(([key, value]) => {
    const name = framework === 'vue' ? kebab(key) : key;
    return typeof value === 'string'
      ? `${name}="${escapeHtml(value)}"`
      : framework === 'vue'
        ? `:${name}='${literal(value)}'`
        : `${name}={${literal(value)}}`;
  });
  if (framework === 'react' && node.slot) attrs.push(`slot="${node.slot}"`);
  const children = [
    ...(node.text ? [`${space}  ${escapeHtml(node.text)}`] : []),
    ...(node.children ?? [])
      .filter((child) => !child.slot)
      .map((child) => nodeFramework(child, framework, indent + 2)),
  ];
  if (framework === 'vue')
    for (const child of (node.children ?? []).filter((item) => item.slot)) {
      children.push(
        `${space}  <template #${child.slot}>\n${nodeFramework({ ...child, slot: undefined }, framework, indent + 4)}\n${space}  </template>`
      );
    }
  const open = `${space}<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}`;
  return children.length ? `${open}>\n${children.join('\n')}\n${space}</${tag}>` : `${open} />`;
}
function imports(entry: ComponentCatalogEntry): string[] {
  const names = new Set([componentExportName(entry.tag)]);
  const visit = (children?: DemoNode[]) =>
    children?.forEach((child) => {
      if (child.tag.startsWith('gt-')) names.add(componentExportName(child.tag));
      visit(child.children);
    });
  visit(entry.demo.children);
  return [...names];
}
function eventPropName(event: string): string {
  return `on${event
    .split('-')
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('')}`;
}

export function createUsageCode(
  entry: ComponentCatalogEntry,
  version: ComponentVersion,
  api: ParsedApi
): string {
  const event = api.rows.find((row) => row.kind === 'Event')?.name;
  const children = entry.demo.children ?? [];
  if (version === 'web-component')
    return [
      "import { defineCustomElements } from '@guyantools/ui-core';",
      '',
      'defineCustomElements();',
      `const component = document.createElement('${entry.tag}');`,
      `Object.assign(component, ${literal(entry.demo.props)});`,
      ...(event
        ? [`component.addEventListener('${event}', (event) => console.log(event.detail));`]
        : []),
      ...(children.length
        ? [`component.innerHTML = ${JSON.stringify(children.map(nodeHtml).join(''))};`]
        : []),
      "document.querySelector('#app')?.append(component);",
    ].join('\n');
  if (version === 'vue') {
    const name = componentExportName(entry.tag);
    const defaultNodes = children
      .filter((child) => !child.slot)
      .map((child) => nodeFramework(child, 'vue', 4));
    const slotNodes = children
      .filter((child) => child.slot)
      .map(
        (child) =>
          `    <template #${child.slot}>\n${nodeFramework({ ...child, slot: undefined }, 'vue', 6)}\n    </template>`
      );
    return [
      '<script setup lang="ts">',
      "import { reactive } from 'vue';",
      `import { ${imports(entry).join(', ')}, registerGuYanVueElements } from '@guyantools/plugin-ui/vue';`,
      'registerGuYanVueElements();',
      `const props = reactive(${literal(entry.demo.props)});`,
      ...(event
        ? [
            'function handleEvent(event: CustomEvent) {',
            '  console.log(event.detail);',
            "  if (event.detail?.value !== undefined && 'value' in props) props.value = event.detail.value;",
            "  if (event.detail?.checked !== undefined && 'checked' in props) props.checked = event.detail.checked;",
            "  if (event.detail?.open !== undefined && 'open' in props) props.open = event.detail.open;",
            "  if (event.detail?.reason && 'visible' in props) props.visible = false;",
            '}',
          ]
        : []),
      '</script>',
      '<template>',
      `  <${name} v-bind="props"${event ? ` @${event}="handleEvent"` : ''}${children.length ? '>' : ' />'}`,
      ...(children.length ? [...defaultNodes, ...slotNodes, `  </${name}>`] : []),
      '</template>',
    ].join('\n');
  }
  const name = componentExportName(entry.tag);
  const childNodes = children.map((child) => nodeFramework(child, 'react', 8));
  return [
    "import { useState } from 'react';",
    `import { ${imports(entry).join(', ')}, registerGuYanReactElements } from '@guyantools/plugin-ui/react';`,
    '',
    'registerGuYanReactElements();',
    '',
    'function Example() {',
    `  const [props, setProps] = useState(${literal(entry.demo.props)});`,
    ...(event
      ? [
          '  function handleEvent(event: CustomEvent) {',
          '    console.log(event.detail);',
          "    if (event.detail?.value !== undefined && 'value' in props) setProps((current) => ({ ...current, value: event.detail.value }));",
          "    if (event.detail?.checked !== undefined && 'checked' in props) setProps((current) => ({ ...current, checked: event.detail.checked }));",
          "    if (event.detail?.open !== undefined && 'open' in props) setProps((current) => ({ ...current, open: event.detail.open }));",
          "    if (event.detail?.reason && 'visible' in props) setProps((current) => ({ ...current, visible: false }));",
          '  }',
        ]
      : []),
    '  return (',
    '    <>',
    `      <${name} {...props}${event ? ` ${eventPropName(event)}={handleEvent}` : ''}${children.length ? '>' : ' />'}`,
    ...(children.length ? [...childNodes, `      </${name}>`] : []),
    '    </>',
    '  );',
    '}',
    '',
    'export default Example;',
  ].join('\n');
}
