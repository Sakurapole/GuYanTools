<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import apiSource from '../../../../../docs/desktop/UI_COMPONENT_API.md?raw';
import UiButton from '@/windows/main/components/ui/UiButton.vue';
import UiInput from '@/windows/main/components/ui/UiInput.vue';
import UiScrollbar from '@/windows/main/components/ui/UiScrollbar.vue';
import ComponentLibraryPreview from './ComponentLibraryPreview.vue';
import {
  cloneDemoProps,
  COMPONENT_CATALOG,
  COMPONENT_GROUPS,
  type ComponentVersion,
} from './component_library_catalog';
import { createUsageCode, parseComponentApis } from './component_library_docs';

const VERSION_OPTIONS: { id: ComponentVersion; label: string }[] = [
  { id: 'web-component', label: '原生 Web Component' },
  { id: 'vue', label: 'Vue' },
  { id: 'react', label: 'React' },
];
const PACKAGE_ENTRY: Record<ComponentVersion, string> = {
  'web-component': '@guyantools/ui-core',
  vue: '@guyantools/plugin-ui/vue',
  react: '@guyantools/plugin-ui/react',
};
const route = useRoute();
const router = useRouter();
const routeFullPath = computed(() => route.fullPath);
const routePath = computed(() => route.path);
const routeParams = computed(() => route.params);
const routeQuery = computed(() => route.query);
const apiByTag = parseComponentApis(apiSource);
const query = ref('');
const copied = ref(false);
const lastEvent = ref<string[]>([]);
const previewSurface = ref<HTMLElement | null>(null);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const selected = computed(() => {
  void routeFullPath.value;
  const id = String(routeParams.value.componentId ?? 'gt-button');
  return (
    COMPONENT_CATALOG.find((entry) => entry.tag === id || entry.tag.slice(3) === id) ??
    COMPONENT_CATALOG[0]
  );
});
const selectedVersion = computed<ComponentVersion>(() => {
  const value = String(routeQuery.value.version ?? 'web-component');
  return VERSION_OPTIONS.some((item) => item.id === value)
    ? (value as ComponentVersion)
    : 'web-component';
});
const selectedApi = computed(
  () => apiByTag.get(selected.value.tag) ?? { rows: [], slots: [], parts: [], variables: [] }
);
const properties = computed(() => selectedApi.value.rows.filter((row) => row.kind === 'Prop'));
const events = computed(() => selectedApi.value.rows.filter((row) => row.kind === 'Event'));
const filtered = computed(() => {
  const value = query.value.trim().toLocaleLowerCase();
  return COMPONENT_CATALOG.filter(
    (entry) =>
      !value ||
      `${entry.tag} ${entry.name} ${entry.summary} ${COMPONENT_GROUPS.find((group) => group.id === entry.group)?.label ?? ''}`
        .toLocaleLowerCase()
        .includes(value)
  );
});
const groups = computed(() =>
  COMPONENT_GROUPS.map((group) => ({
    ...group,
    entries: filtered.value.filter((entry) => entry.group === group.id),
  })).filter((group) => group.entries.length)
);
const demoProps = ref<Record<string, unknown>>(cloneDemoProps(selected.value));
const stateToggle = computed(() => selected.value.demo.stateToggle);
const stateToggleLabel = computed(() =>
  stateToggle.value ? (demoProps.value[stateToggle.value] ? '关闭示例状态' : '打开示例状态') : ''
);
const usageNote = computed(() =>
  selectedVersion.value === 'web-component'
    ? '从 @guyantools/ui-core 注册自定义元素。简单值可用 HTML attribute；数组、对象等复杂值通过元素 property 赋值，事件使用 addEventListener。'
    : selectedVersion.value === 'vue'
      ? '从 @guyantools/plugin-ui/vue 导入 Gt* 包装器。属性以 Vue props 传入，Stencil 事件使用 @gt-* 监听；复杂值通过绑定表达式传递。'
      : '从 @guyantools/plugin-ui/react 导入 Gt* 包装器。属性作为 JSX props 传入，Stencil 事件使用 onGt* 回调，事件参数为 CustomEvent。'
);
const usageCode = computed(() =>
  createUsageCode(selected.value, selectedVersion.value, selectedApi.value)
);
function propertyBinding(name: string): string {
  const kebabName = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  if (selectedVersion.value === 'web-component') return `element.${name} = …`;
  if (selectedVersion.value === 'vue') return `:${kebabName}="…"`;
  return `${name}={…}`;
}

function openComponent(tag: string): void {
  void router.push({
    path: `/components/${tag}`,
    query: { ...routeQuery.value, version: selectedVersion.value },
  });
}
function setVersion(version: ComponentVersion): void {
  void router.replace({ path: routePath.value, query: { ...routeQuery.value, version } });
}
function resetDemo(): void {
  demoProps.value = cloneDemoProps(selected.value);
  lastEvent.value = [];
}
function toggleDemoState(): void {
  const key = stateToggle.value;
  if (!key) return;
  if (selected.value.tag === 'gt-menu' && !demoProps.value.visible) {
    const rect = previewSurface.value?.getBoundingClientRect();
    if (rect) {
      demoProps.value.x = Math.round(rect.left + 24);
      demoProps.value.y = Math.round(rect.top + 96);
    }
  }
  demoProps.value[key] = !Boolean(demoProps.value[key]);
}
function onComponentEvent(eventName: string, event: Event | CustomEvent<unknown>): void {
  const detail =
    (event as CustomEvent<Record<string, unknown>>).detail ??
    (event as Event & { nativeEvent?: CustomEvent<Record<string, unknown>> }).nativeEvent?.detail;
  const eventText = `${eventName}${detail === undefined ? '' : ` · ${JSON.stringify(detail)}`}`;
  lastEvent.value = [...lastEvent.value.slice(-2), eventText];
  if (!detail) return;
  if (eventName === 'gt-close') {
    demoProps.value.visible = false;
    return;
  }
  if (eventName === 'gt-open-change' && typeof detail.open === 'boolean') {
    demoProps.value.open = detail.open;
    return;
  }
  if (eventName === 'gt-expanded-change' && Array.isArray(detail.value)) {
    demoProps.value.expandedIds = detail.value;
    return;
  }
  if ('checked' in detail && typeof detail.checked === 'boolean') {
    demoProps.value.checked = detail.checked;
    return;
  }
  if ('value' in detail) {
    if (selected.value.tag === 'gt-transfer-box') demoProps.value.modelValue = detail.value;
    else if (selected.value.tag === 'gt-tree' && Array.isArray(detail.value))
      demoProps.value.expandedIds = detail.value;
    else if ('value' in demoProps.value) demoProps.value.value = detail.value;
  }
}
async function copyCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText(usageCode.value);
    copied.value = true;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 1600);
  } catch {
    copied.value = false;
  }
}
function onKeydown(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
  event.preventDefault();
  const host = document.querySelector<HTMLElement>('gt-input.component-library__search');
  host?.focus();
  host?.shadowRoot?.querySelector<HTMLInputElement>('input')?.focus();
}

watch(
  () => selected.value.tag,
  () => {
    demoProps.value = cloneDemoProps(selected.value);
    lastEvent.value = [];
  }
);
watch(
  () => routeQuery.value.version,
  (value) => {
    if (!VERSION_OPTIONS.some((item) => item.id === value)) setVersion('web-component');
  },
  { immediate: true }
);
watch(
  () => routeParams.value.componentId,
  (value) => {
    if (value == null) {
      void router.replace({
        path: `/components/${selected.value.tag}`,
        query: { version: selectedVersion.value },
      });
      return;
    }
    const id = String(value);
    if (!COMPONENT_CATALOG.some((entry) => entry.tag === id || entry.tag.slice(3) === id))
      void router.replace(
        `/components/${COMPONENT_CATALOG[0].tag}?version=${selectedVersion.value}`
      );
  },
  { immediate: true }
);
onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (copyTimer) clearTimeout(copyTimer);
});
</script>
<template>
  <div class="component-library">
    <header class="component-library__header">
      <div class="component-library__brand">
        <span class="component-library__brand-mark" aria-hidden="true">GT</span>
        <div>
          <p>GUIYANTOOLS · SHARED UI</p>
          <h1>组件库</h1>
        </div>
      </div>
      <div class="component-library__header-meta">
        <span>{{ COMPONENT_CATALOG.length }} 个组件</span><i></i
        ><span>Web Components · Vue · React</span>
      </div>
    </header>

    <div class="component-library__layout">
      <aside class="component-library__sidebar" aria-label="组件目录">
        <div class="component-library__search-wrap">
          <UiInput
            v-model="query"
            class="component-library__search"
            placeholder="搜索组件或功能"
            aria-label="搜索组件"
          />
          <kbd>Ctrl K</kbd>
        </div>
        <div class="component-library__sidebar-summary">
          <span>目录</span><span>{{ filtered.length }} / {{ COMPONENT_CATALOG.length }}</span>
        </div>
        <UiScrollbar
          class="component-library__navigation-scroll"
          :x="false"
          :y="true"
          always-visible
        >
          <nav class="component-library__navigation">
            <section v-for="group in groups" :key="group.id" class="component-library__group">
              <h2>
                <span>{{ group.label }}</span
                ><small>{{ group.entries.length }}</small>
              </h2>
              <UiButton
                v-for="entry in group.entries"
                :key="entry.tag"
                variant="ghost"
                size="sm"
                class="component-library__nav-item"
                :class="{ 'is-active': selected.tag === entry.tag }"
                :aria-current="selected.tag === entry.tag ? 'page' : undefined"
                @click="openComponent(entry.tag)"
                ><span class="component-library__nav-content"
                  ><span class="component-library__nav-name">{{ entry.name }}</span
                  ><code>{{ entry.tag }}</code></span
                ></UiButton
              >
            </section>
            <p v-if="groups.length === 0" class="component-library__no-results">没有匹配的组件</p>
          </nav>
        </UiScrollbar>
      </aside>

      <UiScrollbar class="component-library__content-scroll" :x="true" :y="true" always-visible>
        <main class="component-library__content">
          <div class="component-library__breadcrumbs">
            <span>组件库</span><span>/</span
            ><span>{{ COMPONENT_GROUPS.find((group) => group.id === selected.group)?.label }}</span
            ><span>/</span><code>{{ selected.tag }}</code>
          </div>
          <section class="component-library__intro">
            <div>
              <div class="component-library__title-line">
                <h2>{{ selected.name }}</h2>
                <code>{{ selected.tag }}</code>
              </div>
              <p>{{ selected.summary }}</p>
            </div>
            <div class="component-library__versions" role="group" aria-label="选择组件版本">
              <UiButton
                v-for="version in VERSION_OPTIONS"
                :key="version.id"
                size="sm"
                :variant="selectedVersion === version.id ? 'primary' : 'ghost'"
                :aria-pressed="selectedVersion === version.id"
                @click="setVersion(version.id)"
                >{{ version.label }}</UiButton
              >
            </div>
          </section>

          <section class="component-library__preview-panel" aria-label="组件交互示例">
            <div class="component-library__panel-heading">
              <div>
                <span class="component-library__eyebrow">LIVE PREVIEW</span>
                <h3>交互示例</h3>
              </div>
              <div class="component-library__preview-actions">
                <UiButton
                  v-if="stateToggle"
                  size="sm"
                  variant="secondary"
                  @click="toggleDemoState"
                  >{{ stateToggleLabel }}</UiButton
                >
                <UiButton size="sm" variant="ghost" @click="resetDemo">重置</UiButton>
              </div>
            </div>
            <div ref="previewSurface" class="component-library__preview-surface">
              <ComponentLibraryPreview
                :key="`${selected.tag}:${selectedVersion}`"
                :tag="selected.tag"
                :version="selectedVersion"
                :demo-props="demoProps"
                :children="selected.demo.children"
                :events="events.map((event) => event.name)"
                @component-event="onComponentEvent"
              />
            </div>
            <div class="component-library__event-status" aria-live="polite">
              <span class="component-library__event-indicator"></span>
              <span>{{
                lastEvent.length ? lastEvent.join('  →  ') : '操作示例，查看组件发出的事件'
              }}</span>
            </div>
          </section>

          <section class="component-library__usage">
            <div class="component-library__usage-copy">
              <span class="component-library__eyebrow">{{
                selectedVersion === 'web-component'
                  ? 'CUSTOM ELEMENT'
                  : selectedVersion.toUpperCase() + ' BINDING'
              }}</span>
              <h3>导入与使用</h3>
              <p>{{ usageNote }}</p>
            </div>
            <code class="component-library__package-entry">{{
              PACKAGE_ENTRY[selectedVersion]
            }}</code>
          </section>

          <div class="component-library__reference-grid">
            <section class="component-library__reference-panel component-library__api-panel">
              <div class="component-library__panel-heading">
                <div>
                  <span class="component-library__eyebrow">API REFERENCE</span>
                  <h3>属性与事件</h3>
                </div>
                <span class="component-library__api-count"
                  >{{ properties.length }} 属性 · {{ events.length }} 事件</span
                >
              </div>
              <div v-if="selectedApi.rows.length" class="component-library__api-table-wrap">
                <table class="component-library__api-table">
                  <thead>
                    <tr>
                      <th>类型</th>
                      <th>名称</th>
                      <th>数据类型</th>
                      <th>默认值 / 当前写法</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in selectedApi.rows" :key="`${row.kind}:${row.name}`">
                      <td>
                        <span
                          class="component-library__api-kind"
                          :class="`is-${row.kind.toLowerCase()}`"
                          >{{
                            row.kind === 'Prop' ? '属性' : row.kind === 'Event' ? '事件' : '方法'
                          }}</span
                        >
                      </td>
                      <td>
                        <code>{{ row.name }}</code>
                      </td>
                      <td>
                        <code>{{ row.type }}</code>
                      </td>
                      <td>
                        <code v-if="row.kind === 'Event'">{{
                          selectedVersion === 'react'
                            ? `on${row.name
                                .split('-')
                                .map((part) => part[0].toUpperCase() + part.slice(1))
                                .join('')}`
                            : selectedVersion === 'vue'
                              ? `@${row.name}`
                              : row.name
                        }}</code
                        ><template v-else-if="row.kind === 'Prop'"
                          ><code>{{ row.defaultValue || '—' }}</code
                          ><small class="component-library__api-binding"
                            ><code>{{ propertyBinding(row.name) }}</code></small
                          ></template
                        ><code v-else>—</code>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="component-library__empty-api">该组件没有公开的属性、事件或方法。</p>
              <div v-if="selectedApi.slots.length" class="component-library__api-footnote">
                <strong>插槽</strong
                ><code v-for="slot in selectedApi.slots" :key="slot">{{ slot }}</code>
              </div>
              <div v-if="selectedApi.parts.length" class="component-library__api-footnote">
                <strong>CSS parts</strong
                ><code v-for="part in selectedApi.parts" :key="part">{{ part }}</code>
              </div>
              <div
                v-if="selectedApi.variables.length"
                class="component-library__api-footnote component-library__api-footnote--variables"
              >
                <strong>CSS variables</strong
                ><code v-for="variable in selectedApi.variables" :key="variable">{{
                  variable
                }}</code>
              </div>
            </section>

            <section class="component-library__reference-panel component-library__code-panel">
              <div class="component-library__panel-heading">
                <div>
                  <span class="component-library__eyebrow">{{
                    selectedVersion === 'web-component'
                      ? 'HTML + JAVASCRIPT'
                      : selectedVersion.toUpperCase() + ' EXAMPLE'
                  }}</span>
                  <h3>完整示例代码</h3>
                </div>
                <UiButton size="sm" variant="secondary" @click="copyCode">{{
                  copied ? '已复制' : '复制代码'
                }}</UiButton>
              </div>
              <div class="component-library__code-import">
                <span>导入入口</span><code>{{ PACKAGE_ENTRY[selectedVersion] }}</code>
              </div>
              <pre class="component-library__code"><code>{{ usageCode }}</code></pre>
              <p class="component-library__code-note">
                示例按当前组件和版本生成；对象、数组属性会通过对应版本的 property / prop 传入。
              </p>
            </section>
          </div>
        </main>
      </UiScrollbar>
    </div>
  </div>
</template>

<style lang="scss" scoped src="./component_library.scss"></style>
