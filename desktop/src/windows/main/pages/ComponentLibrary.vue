<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import apiSource from '../../../../../docs/desktop/UI_COMPONENT_API.md?raw';
import UiButton from '@/windows/main/components/ui/UiButton.vue';
import UiIconButton from '@/windows/main/components/ui/UiIconButton.vue';
import UiInput from '@/windows/main/components/ui/UiInput.vue';
import UiScrollbar from '@/windows/main/components/ui/UiScrollbar.vue';
import UiSelect, { type UiSelectOption } from '@/windows/main/components/ui/UiSelect.vue';
import UiSwitch from '@/windows/main/components/ui/UiSwitch.vue';
import UiTabs, { type UiTabItem } from '@/windows/main/components/ui/UiTabs.vue';
import ComponentLibraryPreview from './ComponentLibraryPreview.vue';
import {
  cloneDemoProps,
  COMPONENT_CATALOG,
  COMPONENT_GROUPS,
  componentExportName,
  resolveCatalogEntry,
  type ComponentVersion,
} from './component_library_catalog';
import {
  createUsageCode,
  extractPlaygroundControls,
  highlightCodeLines,
  parseComponentApis,
  splitTypeTokens,
  type ApiRow,
} from './component_library_docs';

type ApiFilterKind = 'all' | 'Prop' | 'Event' | 'Method';

const VERSION_TABS: UiTabItem[] = [
  { key: 'web-component', label: 'Web Component' },
  { key: 'vue', label: 'Vue' },
  { key: 'react', label: 'React' },
];

const PACKAGE_ENTRY: Record<ComponentVersion, string> = {
  'web-component': '@guyantools/ui-core',
  vue: '@guyantools/plugin-ui/vue',
  react: '@guyantools/plugin-ui/react',
};

const CODE_FILENAME: Record<ComponentVersion, string> = {
  'web-component': 'example.ts',
  vue: 'Example.vue',
  react: 'Example.tsx',
};

const CODE_EYEBROW: Record<ComponentVersion, string> = {
  'web-component': 'CUSTOM ELEMENT · TYPESCRIPT',
  vue: 'VUE 3 · SFC',
  react: 'REACT · TSX',
};

function resolveVersion(value: unknown): ComponentVersion {
  const text = typeof value === 'string' ? value : '';
  return VERSION_TABS.some((item) => item.key === text)
    ? (text as ComponentVersion)
    : 'web-component';
}

const route = useRoute();
const router = useRouter();
const apiByTag = parseComponentApis(apiSource);

const selectedTag = ref<string>(resolveCatalogEntry(route.params.componentId).tag);
const selectedVersion = ref<ComponentVersion>(resolveVersion(route.query.version));
const query = ref('');
const apiFilter = ref<ApiFilterKind>('all');
const copiedCode = ref(false);
const copiedToken = ref('');
const lastEvent = ref<string[]>([]);
const previewSurface = ref<HTMLElement | null>(null);
const contentScrollbar = ref<InstanceType<typeof UiScrollbar> | null>(null);
const searchInput = ref<InstanceType<typeof UiInput> | null>(null);

let copyCodeTimer: ReturnType<typeof setTimeout> | undefined;
let copyTokenTimer: ReturnType<typeof setTimeout> | undefined;

const selected = computed(() => resolveCatalogEntry(selectedTag.value));
const selectedGroupLabel = computed(
  () => COMPONENT_GROUPS.find((group) => group.id === selected.value.group)?.label ?? ''
);
const selectedExportName = computed(() => componentExportName(selected.value.tag));
const selectedApi = computed(
  () => apiByTag.get(selected.value.tag) ?? { rows: [], slots: [], parts: [], variables: [] }
);
const properties = computed(() => selectedApi.value.rows.filter((row) => row.kind === 'Prop'));
const events = computed(() => selectedApi.value.rows.filter((row) => row.kind === 'Event'));
const methods = computed(() => selectedApi.value.rows.filter((row) => row.kind === 'Method'));
const hasStyleContracts = computed(
  () =>
    selectedApi.value.slots.length > 0 ||
    selectedApi.value.parts.length > 0 ||
    selectedApi.value.variables.length > 0
);

const apiFilterTabs = computed<UiTabItem[]>(() => {
  const tabs: UiTabItem[] = [{ key: 'all', label: `全部 (${selectedApi.value.rows.length})` }];
  if (properties.value.length) tabs.push({ key: 'Prop', label: `属性 (${properties.value.length})` });
  if (events.value.length) tabs.push({ key: 'Event', label: `事件 (${events.value.length})` });
  if (methods.value.length) tabs.push({ key: 'Method', label: `方法 (${methods.value.length})` });
  return tabs;
});

const visibleApiRows = computed<ApiRow[]>(() =>
  apiFilter.value === 'all'
    ? selectedApi.value.rows
    : selectedApi.value.rows.filter((row) => row.kind === apiFilter.value)
);

const filtered = computed(() => {
  const value = query.value.trim().toLocaleLowerCase();
  if (!value) return COMPONENT_CATALOG;
  return COMPONENT_CATALOG.filter((entry) => {
    const groupLabel = COMPONENT_GROUPS.find((group) => group.id === entry.group)?.label ?? '';
    return `${entry.tag} ${entry.name} ${entry.summary} ${groupLabel}`
      .toLocaleLowerCase()
      .includes(value);
  });
});

const groups = computed(() =>
  COMPONENT_GROUPS.map((group) => ({
    ...group,
    entries: filtered.value.filter((entry) => entry.group === group.id),
  })).filter((group) => group.entries.length)
);

const demoProps = ref<Record<string, unknown>>(cloneDemoProps(selected.value));
const stateToggle = computed(() => selected.value.demo.stateToggle);
const isOverlayOpen = computed(() =>
  stateToggle.value ? Boolean(demoProps.value[stateToggle.value]) : false
);
const stateToggleLabel = computed(() => {
  if (!stateToggle.value) return '';
  if (selected.value.demo.stateLabel) {
    return isOverlayOpen.value
      ? selected.value.demo.stateLabel.close
      : selected.value.demo.stateLabel.open;
  }
  return isOverlayOpen.value ? '关闭示例状态' : '打开示例状态';
});

const playgroundControls = computed(() =>
  extractPlaygroundControls(selectedApi.value, demoProps.value, stateToggle.value)
);

const hasModifiedDemo = computed(
  () => JSON.stringify(demoProps.value) !== JSON.stringify(selected.value.demo.props)
);

const usageNote = computed(() =>
  selectedVersion.value === 'web-component'
    ? '从 @guyantools/ui-core 注册自定义元素。标量值可直接写为 HTML attribute；数组、对象等复杂属性通过 DOM property 赋值，事件使用 addEventListener 监听。'
    : selectedVersion.value === 'vue'
      ? '从 @guyantools/plugin-ui/vue 导入 Gt* 包装器。属性按标准 Vue props 传入，Stencil 自定义事件使用 @gt-* 监听，复杂值通过动态绑定传递。'
      : '从 @guyantools/plugin-ui/react 导入 Gt* 包装器。属性按 JSX props 传入，Stencil 事件使用 onGt* 回调接收 CustomEvent。'
);

const usageCode = computed(() =>
  createUsageCode(selected.value, selectedVersion.value, selectedApi.value, demoProps.value)
);

const highlightedCodeLines = computed(() => highlightCodeLines(usageCode.value));

function formatApiBinding(row: ApiRow): string {
  if (row.kind === 'Event') {
    if (selectedVersion.value === 'react') {
      return `on${row.name
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('')}`;
    }
    if (selectedVersion.value === 'vue') return `@${row.name}`;
    return `addEventListener('${row.name}', …)`;
  }
  if (row.kind === 'Prop') {
    const kebabName = row.name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    if (selectedVersion.value === 'web-component') return `el.${row.name} = …`;
    if (selectedVersion.value === 'vue') return `:${kebabName}="…"`;
    return `${row.name}={…}`;
  }
  return `await el.${row.name}()`;
}

function getPropDefaultValue(propName: string): unknown {
  if (propName in demoProps.value) return demoProps.value[propName];
  const row = properties.value.find((item) => item.name === propName);
  if (!row) return undefined;
  const raw = row.defaultValue.replace(/^['"]|['"]$/g, '');
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw;
}

function enumSelectOptions(options: string[]): UiSelectOption[] {
  return options.map((option) => ({ label: option, value: option }));
}

function setDemoProp(propName: string, value: unknown): void {
  // Component events can carry values outside the documented prop types. Never forward a Symbol into a DOM property.
  if (typeof value === 'symbol') return;
  demoProps.value = {
    ...demoProps.value,
    [propName]: value,
  };
}

function syncRouteUrl(tag: string, version: ComponentVersion): void {
  const targetPath = `/components/${tag}`;
  const currentVersion = typeof route.query.version === 'string' ? route.query.version : '';
  if (route.path === targetPath && currentVersion === version) return;
  void router.replace({
    path: targetPath,
    query: { ...route.query, version },
  });
}

function openComponent(tag: string): void {
  const next = resolveCatalogEntry(tag);
  if (selectedTag.value !== next.tag) {
    selectedTag.value = next.tag;
  }
  syncRouteUrl(next.tag, selectedVersion.value);
  void nextTick(() => {
    void contentScrollbar.value?.scrollTo({ top: 0, behavior: 'auto' });
  });
}

function setVersion(version: string): void {
  const nextVersion = resolveVersion(version);
  selectedVersion.value = nextVersion;
  syncRouteUrl(selectedTag.value, nextVersion);
}

function setApiFilter(value: string): void {
  if (value === 'all' || value === 'Prop' || value === 'Event' || value === 'Method') {
    apiFilter.value = value;
  }
}

function resetDemo(): void {
  demoProps.value = cloneDemoProps(selected.value);
  lastEvent.value = [];
}

function clearEvents(): void {
  lastEvent.value = [];
}

function closeOverlayDemo(): void {
  const key = stateToggle.value;
  if (!key) return;
  demoProps.value = {
    ...demoProps.value,
    [key]: false,
  };
}

function toggleDemoState(): void {
  const key = stateToggle.value;
  if (!key) return;
  const nextOpen = !demoProps.value[key];
  const patch: Record<string, unknown> = { [key]: nextOpen };
  if (selected.value.tag === 'gt-menu' && nextOpen) {
    const rect = previewSurface.value?.getBoundingClientRect();
    if (rect) {
      patch.x = Math.round(rect.left + Math.min(rect.width * 0.42, 240));
      patch.y = Math.round(rect.top + 84);
    }
  }
  demoProps.value = {
    ...demoProps.value,
    ...patch,
  };
}

function onComponentEvent(eventName: string, event: Event | CustomEvent<unknown>): void {
  const detail =
    (event as CustomEvent<Record<string, unknown>>).detail ??
    (event as Event & { nativeEvent?: CustomEvent<Record<string, unknown>> }).nativeEvent?.detail;
  const eventText = `${eventName}${detail === undefined ? '' : ` · ${JSON.stringify(detail)}`}`;
  lastEvent.value = [...lastEvent.value.slice(-3), eventText];
  if (!detail) return;
  if (eventName === 'gt-close') {
    if ('visible' in demoProps.value) setDemoProp('visible', false);
    if ('modelValue' in demoProps.value && selected.value.tag === 'gt-popup-surface') {
      setDemoProp('modelValue', false);
    }
    return;
  }
  if (eventName === 'gt-open-change' && typeof detail.open === 'boolean') {
    if (selected.value.tag === 'gt-popup-surface') {
      setDemoProp('modelValue', detail.open);
    } else {
      setDemoProp('open', detail.open);
    }
    return;
  }
  if (eventName === 'gt-expanded-change' && Array.isArray(detail.value)) {
    setDemoProp('expandedIds', detail.value);
    return;
  }
  if ('checked' in detail && typeof detail.checked === 'boolean') {
    setDemoProp('checked', detail.checked);
    return;
  }
  if ('value' in detail) {
    if (selected.value.tag === 'gt-transfer-box') setDemoProp('modelValue', detail.value);
    else if (selected.value.tag === 'gt-tree' && Array.isArray(detail.value))
      setDemoProp('expandedIds', detail.value);
    else if ('value' in demoProps.value) setDemoProp('value', detail.value);
  }
}

async function copyCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText(usageCode.value);
    copiedCode.value = true;
    if (copyCodeTimer) clearTimeout(copyCodeTimer);
    copyCodeTimer = setTimeout(() => {
      copiedCode.value = false;
    }, 1600);
  } catch {
    copiedCode.value = false;
  }
}

async function copySnippet(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copiedToken.value = text;
    if (copyTokenTimer) clearTimeout(copyTokenTimer);
    copyTokenTimer = setTimeout(() => {
      copiedToken.value = '';
    }, 1500);
  } catch {
    copiedToken.value = '';
  }
}

function clearSearch(): void {
  query.value = '';
  searchInput.value?.focus();
}

async function scrollToSection(sectionId: string): Promise<void> {
  const viewport = contentScrollbar.value?.viewportRef;
  const target = document.getElementById(sectionId);
  if (!viewport || !target) return;
  const top =
    viewport.scrollTop + target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 16;
  await contentScrollbar.value?.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

function onKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    searchInput.value?.focus();
    return;
  }
  if (event.key === 'Escape' && query.value) {
    query.value = '';
  }
}

watch(
  () => selected.value.tag,
  () => {
    demoProps.value = cloneDemoProps(selected.value);
    lastEvent.value = [];
    apiFilter.value = 'all';
  }
);

watch(
  () => route.params.componentId,
  (value) => {
    const resolved = resolveCatalogEntry(value);
    if (selectedTag.value !== resolved.tag) {
      selectedTag.value = resolved.tag;
    }
    const rawId = typeof value === 'string' ? value.trim() : '';
    if (!rawId || (rawId !== resolved.tag && rawId !== resolved.tag.slice(3))) {
      syncRouteUrl(resolved.tag, selectedVersion.value);
    }
  },
  { immediate: true }
);

watch(
  () => route.query.version,
  (value) => {
    const resolved = resolveVersion(value);
    if (selectedVersion.value !== resolved) {
      selectedVersion.value = resolved;
    }
    if (value !== resolved) {
      syncRouteUrl(selectedTag.value, resolved);
    }
  },
  { immediate: true }
);

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (copyCodeTimer) clearTimeout(copyCodeTimer);
  if (copyTokenTimer) clearTimeout(copyTokenTimer);
});
</script>

<template>
  <div class="component-library">
    <header class="component-library__header">
      <div class="component-library__brand">
        <span class="component-library__brand-mark" aria-hidden="true">GT</span>
        <div class="component-library__brand-copy">
          <div class="component-library__brand-title-row">
            <h1>组件库</h1>
            <span class="component-library__count-pill">{{ COMPONENT_CATALOG.length }} 组件</span>
          </div>
          <p>GuYanTools · Shared UI Workbench</p>
        </div>
      </div>

      <div class="component-library__header-actions">
        <div class="component-library__header-meta">
          <span>Web Components</span>
          <i aria-hidden="true"></i>
          <span>Vue 3</span>
          <i aria-hidden="true"></i>
          <span>React</span>
        </div>
        <UiButton
          class="component-library__back-btn"
          variant="ghost"
          size="sm"
          @click="router.push('/plugins')"
        >
          <template #prefix>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="m15 18-6-6 6-6"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </template>
          返回插件平台
        </UiButton>
      </div>
    </header>

    <div class="component-library__layout">
      <aside class="component-library__sidebar" aria-label="组件目录">
        <div class="component-library__sidebar-top">
          <UiInput
            ref="searchInput"
            v-model="query"
            size="sm"
            class="component-library__search"
            placeholder="搜索组件或标签…"
            aria-label="搜索组件"
          >
            <template #prefix>
              <svg
                class="component-library__input-icon"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2" />
                <path
                  d="m20 20-3.5-3.5"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </svg>
            </template>
            <template #suffix>
              <UiIconButton
                v-if="query"
                class="component-library__search-clear"
                variant="ghost"
                size="sm"
                shape="circle"
                title="清空搜索"
                aria-label="清空搜索"
                @click="clearSearch"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="m18 6-12 12M6 6l12 12"
                    stroke="currentColor"
                    stroke-width="2.2"
                    stroke-linecap="round"
                  />
                </svg>
              </UiIconButton>
              <kbd v-else class="component-library__shortcut">Ctrl K</kbd>
            </template>
          </UiInput>

          <div class="component-library__sidebar-summary">
            <span>全部目录</span>
            <span class="component-library__sidebar-count">
              {{ filtered.length }} / {{ COMPONENT_CATALOG.length }}
            </span>
          </div>
        </div>

        <UiScrollbar
          class="component-library__navigation-scroll"
          :x="false"
          :y="true"
          :size="6"
          show-on-hover
        >
          <nav class="component-library__navigation" aria-label="组件列表">
            <section v-for="group in groups" :key="group.id" class="component-library__group">
              <div class="component-library__group-header">
                <h2>{{ group.label }}</h2>
                <span>{{ group.entries.length }}</span>
              </div>
              <div class="component-library__group-items">
                <UiButton
                  v-for="entry in group.entries"
                  :key="entry.tag"
                  variant="ghost"
                  size="sm"
                  class="component-library__nav-item"
                  :class="{ 'is-active': selected.tag === entry.tag }"
                  :aria-current="selected.tag === entry.tag ? 'page' : undefined"
                  @click="openComponent(entry.tag)"
                >
                  <span class="component-library__nav-content">
                    <span class="component-library__nav-row">
                      <span class="component-library__nav-name">{{ entry.name }}</span>
                      <span
                        v-if="selected.tag === entry.tag"
                        class="component-library__nav-dot"
                        aria-hidden="true"
                      />
                    </span>
                    <code class="component-library__nav-tag">{{ entry.tag }}</code>
                  </span>
                </UiButton>
              </div>
            </section>
            <div v-if="groups.length === 0" class="component-library__no-results">
              <strong>未找到匹配组件</strong>
              <span>尝试输入标签名（如 gt-button）或中文关键词</span>
              <UiButton size="sm" variant="secondary" @click="clearSearch">重置搜索</UiButton>
            </div>
          </nav>
        </UiScrollbar>
      </aside>

      <UiScrollbar
        ref="contentScrollbar"
        class="component-library__content-scroll"
        :x="false"
        :y="true"
        :size="6"
        show-on-hover
      >
        <main class="component-library__content">
          <header class="component-library__hero">
            <div class="component-library__breadcrumbs">
              <span>组件库</span>
              <span class="component-library__breadcrumb-sep">/</span>
              <span>{{ selectedGroupLabel }}</span>
              <span class="component-library__breadcrumb-sep">/</span>
              <code>{{ selected.tag }}</code>
            </div>

            <div class="component-library__intro">
              <div class="component-library__intro-copy">
                <div class="component-library__title-line">
                  <h2>{{ selected.name }}</h2>
                  <UiButton
                    class="component-library__tag-copy"
                    variant="ghost"
                    size="sm"
                    :title="`点击复制 ${selected.tag}`"
                    @click="copySnippet(selected.tag)"
                  >
                    <code>&lt;{{ selected.tag }}&gt;</code>
                    <span class="component-library__tag-copy-state">
                      {{ copiedToken === selected.tag ? '已复制' : '复制' }}
                    </span>
                  </UiButton>
                  <code v-if="selectedVersion !== 'web-component'" class="component-library__export-pill">
                    {{ selectedExportName }}
                  </code>
                </div>
                <p>{{ selected.summary }}</p>
              </div>

              <div class="component-library__version-control">
                <span class="component-library__version-label">目标框架</span>
                <UiTabs
                  class="component-library__version-tabs"
                  :model-value="selectedVersion"
                  :items="VERSION_TABS"
                  variant="segmented"
                  size="sm"
                  aria-label="选择组件框架版本"
                  @update:model-value="setVersion"
                />
              </div>
            </div>

            <nav class="component-library__quick-nav" aria-label="本页区块跳转">
              <UiButton
                class="component-library__quick-link"
                variant="ghost"
                size="sm"
                @click="scrollToSection('section-preview')"
                >交互示例</UiButton
              >
              <UiButton
                class="component-library__quick-link"
                variant="ghost"
                size="sm"
                @click="scrollToSection('section-code')"
                >导入与代码</UiButton
              >
              <UiButton
                class="component-library__quick-link"
                variant="ghost"
                size="sm"
                @click="scrollToSection('section-api')"
                >API 参考（{{ selectedApi.rows.length }}）</UiButton
              >
              <UiButton
                v-if="hasStyleContracts"
                class="component-library__quick-link"
                variant="ghost"
                size="sm"
                @click="scrollToSection('section-tokens')"
                >插槽与样式契约</UiButton
              >
            </nav>
          </header>

          <section
            id="section-preview"
            class="component-library__panel component-library__preview-panel"
            aria-label="组件交互示例"
          >
            <div class="component-library__panel-heading">
              <div class="component-library__panel-title">
                <span class="component-library__eyebrow">LIVE PREVIEW</span>
                <div class="component-library__panel-title-row">
                  <h3>交互示例</h3>
                  <span class="component-library__runtime-pill">
                    {{ VERSION_TABS.find((item) => item.key === selectedVersion)?.label }}
                  </span>
                </div>
              </div>
              <div class="component-library__preview-actions">
                <UiButton
                  v-if="stateToggle && (selected.demo.layout !== 'overlay' || isOverlayOpen)"
                  class="component-library__toolbar-btn"
                  size="sm"
                  :variant="isOverlayOpen ? 'primary' : 'secondary'"
                  @click="toggleDemoState"
                  >{{ stateToggleLabel }}</UiButton
                >
                <UiButton
                  class="component-library__toolbar-btn"
                  size="sm"
                  :variant="hasModifiedDemo ? 'secondary' : 'ghost'"
                  :disabled="!hasModifiedDemo && lastEvent.length === 0"
                  @click="resetDemo"
                  >重置示例</UiButton
                >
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
                :layout="selected.demo.layout"
                :state-toggle="selected.demo.stateToggle"
                :state-label="selected.demo.stateLabel"
                @component-event="onComponentEvent"
                @toggle-state="toggleDemoState"
                @request-close="closeOverlayDemo"
              />
            </div>

            <div v-if="playgroundControls.length" class="component-library__playground">
              <div class="component-library__playground-head">
                <span class="component-library__playground-label">实时属性调试</span>
                <span class="component-library__playground-hint">修改属性将同步更新预览与下方代码</span>
              </div>
              <div class="component-library__playground-grid">
                <div
                  v-for="control in playgroundControls"
                  :key="control.name"
                  class="component-library__control-item"
                  :class="`component-library__control-item--${control.kind}`"
                >
                  <span class="component-library__control-name">
                    <code>{{ control.name }}</code>
                  </span>

                  <template v-if="control.kind === 'boolean'">
                    <UiSwitch
                      class="component-library__control-switch"
                      size="sm"
                      :model-value="Boolean(getPropDefaultValue(control.name))"
                      :aria-label="`切换 ${control.name}`"
                      @update:model-value="setDemoProp(control.name, $event)"
                    />
                  </template>

                  <template v-else-if="control.options.length <= 4">
                    <div class="component-library__enum-pills" role="group" :aria-label="control.name">
                      <UiButton
                        v-for="option in control.options"
                        :key="option"
                        size="sm"
                        variant="ghost"
                        class="component-library__enum-pill"
                        :class="{ 'is-selected': String(getPropDefaultValue(control.name)) === option }"
                        :aria-pressed="String(getPropDefaultValue(control.name)) === option"
                        @click="setDemoProp(control.name, option)"
                        >{{ option }}</UiButton
                      >
                    </div>
                  </template>

                  <template v-else>
                    <UiSelect
                      class="component-library__control-select"
                      size="sm"
                      :model-value="String(getPropDefaultValue(control.name) ?? control.options[0])"
                      :options="enumSelectOptions(control.options)"
                      @update:model-value="setDemoProp(control.name, String($event))"
                    />
                  </template>
                </div>
              </div>
            </div>

            <div class="component-library__event-status" aria-live="polite">
              <div class="component-library__event-left">
                <span
                  class="component-library__event-indicator"
                  :class="{ 'is-live': lastEvent.length > 0 }"
                ></span>
                <span class="component-library__event-label">事件日志</span>
                <div v-if="lastEvent.length" class="component-library__event-chips">
                  <code v-for="(item, index) in lastEvent" :key="`${index}:${item}`">{{ item }}</code>
                </div>
                <span v-else class="component-library__event-placeholder">
                  操作上方组件，实时查看发出的自定义事件与 payload
                </span>
              </div>
              <UiButton
                v-if="lastEvent.length"
                class="component-library__event-clear"
                variant="ghost"
                size="sm"
                @click="clearEvents"
                >清空</UiButton
              >
            </div>
          </section>

          <section
            id="section-code"
            class="component-library__panel component-library__code-panel"
            aria-label="导入与示例代码"
          >
            <div class="component-library__panel-heading">
              <div class="component-library__panel-title">
                <span class="component-library__eyebrow">{{ CODE_EYEBROW[selectedVersion] }}</span>
                <h3>导入与完整示例</h3>
              </div>
              <div class="component-library__code-actions">
                <UiButton
                  class="component-library__package-btn"
                  variant="ghost"
                  size="sm"
                  :title="`复制导入路径 ${PACKAGE_ENTRY[selectedVersion]}`"
                  @click="copySnippet(PACKAGE_ENTRY[selectedVersion])"
                >
                  <code>{{ PACKAGE_ENTRY[selectedVersion] }}</code>
                  <span v-if="copiedToken === PACKAGE_ENTRY[selectedVersion]">已复制</span>
                </UiButton>
                <UiButton
                  class="component-library__copy-btn"
                  size="sm"
                  :variant="copiedCode ? 'primary' : 'secondary'"
                  @click="copyCode"
                >
                  <template #prefix>
                    <svg
                      v-if="copiedCode"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="m5 12 4.5 4.5L19 7"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                    <svg
                      v-else
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      aria-hidden="true"
                    >
                      <rect
                        x="9"
                        y="9"
                        width="11"
                        height="11"
                        rx="2"
                        stroke="currentColor"
                        stroke-width="1.8"
                      />
                      <path
                        d="M15 9V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h4"
                        stroke="currentColor"
                        stroke-width="1.8"
                      />
                    </svg>
                  </template>
                  {{ copiedCode ? '已复制代码' : '复制代码' }}
                </UiButton>
              </div>
            </div>

            <div class="component-library__usage-banner">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="9.5" stroke="currentColor" stroke-width="1.75" />
                <path
                  d="M12 11v5M12 7.8h.01"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </svg>
              <p>{{ usageNote }}</p>
            </div>

            <div class="component-library__code-frame">
              <div class="component-library__code-bar">
                <span class="component-library__code-filename">{{
                  CODE_FILENAME[selectedVersion]
                }}</span>
                <span class="component-library__code-meta">
                  {{ highlightedCodeLines.length }} 行 · 随属性调试实时同步
                </span>
              </div>
              <UiScrollbar
                class="component-library__code-scroll"
                :x="true"
                :y="true"
                :size="6"
                show-on-hover
              >
                <div class="component-library__code-body" role="region" aria-label="示例代码">
                  <div
                    v-for="(lineHtml, index) in highlightedCodeLines"
                    :key="index"
                    class="component-library__code-line"
                  >
                    <span class="component-library__code-ln" aria-hidden="true">{{
                      index + 1
                    }}</span>
                    <span class="component-library__code-text" v-html="lineHtml" />
                  </div>
                </div>
              </UiScrollbar>
            </div>
          </section>

          <section
            id="section-api"
            class="component-library__panel component-library__api-panel"
            aria-label="组件 API 参考"
          >
            <div class="component-library__panel-heading">
              <div class="component-library__panel-title">
                <span class="component-library__eyebrow">API REFERENCE</span>
                <div class="component-library__panel-title-row">
                  <h3>属性、事件与方法</h3>
                  <span class="component-library__api-count">
                    {{ properties.length }} 属性 · {{ events.length }} 事件
                    <template v-if="methods.length"> · {{ methods.length }} 方法</template>
                  </span>
                </div>
              </div>
              <UiTabs
                v-if="apiFilterTabs.length > 2"
                class="component-library__api-filter"
                :model-value="apiFilter"
                :items="apiFilterTabs"
                variant="segmented"
                size="sm"
                aria-label="筛选 API 类别"
                @update:model-value="setApiFilter"
              />
            </div>

            <UiScrollbar
              v-if="visibleApiRows.length"
              class="component-library__table-scroll"
              :x="true"
              :y="false"
              :size="6"
              show-on-hover
            >
              <table class="component-library__api-table">
                <thead>
                  <tr>
                    <th class="col-name">名称</th>
                    <th class="col-type">数据类型</th>
                    <th class="col-default">默认值</th>
                    <th class="col-usage">当前版本写法</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in visibleApiRows" :key="`${row.kind}:${row.name}`">
                    <td class="col-name">
                      <div class="component-library__api-name-cell">
                        <span
                          class="component-library__api-kind"
                          :class="`is-${row.kind.toLowerCase()}`"
                          >{{
                            row.kind === 'Prop' ? '属性' : row.kind === 'Event' ? '事件' : '方法'
                          }}</span
                        >
                        <code class="component-library__api-symbol">{{ row.name }}</code>
                      </div>
                      <span
                        v-if="row.attribute"
                        class="component-library__api-attr"
                      >
                        attr: <code>{{ row.attribute }}</code>
                      </span>
                    </td>
                    <td class="col-type">
                      <div class="component-library__type-list">
                        <code
                          v-for="(token, tokenIndex) in splitTypeTokens(row.type)"
                          :key="`${row.name}:${tokenIndex}`"
                          class="component-library__type-chip"
                          >{{ token }}</code
                        >
                      </div>
                    </td>
                    <td class="col-default">
                      <code class="component-library__default-code">{{
                        row.defaultValue || '—'
                      }}</code>
                    </td>
                    <td class="col-usage">
                      <UiButton
                        class="component-library__binding-btn"
                        variant="ghost"
                        size="sm"
                        :title="`点击复制 ${formatApiBinding(row)}`"
                        @click="copySnippet(formatApiBinding(row))"
                      >
                        <code>{{ formatApiBinding(row) }}</code>
                        <span
                          v-if="copiedToken === formatApiBinding(row)"
                          class="component-library__copied-flag"
                          >已复制</span
                        >
                      </UiButton>
                    </td>
                  </tr>
                </tbody>
              </table>
            </UiScrollbar>
            <p v-else class="component-library__empty-api">该组件没有公开的属性、事件或方法。</p>

            <div v-if="hasStyleContracts" id="section-tokens" class="component-library__contracts">
              <div v-if="selectedApi.slots.length" class="component-library__contract-row">
                <div class="component-library__contract-label">
                  <strong>插槽 Slots</strong>
                  <span>{{ selectedApi.slots.length }}</span>
                </div>
                <div class="component-library__contract-chips">
                  <UiButton
                    v-for="slotName in selectedApi.slots"
                    :key="slotName"
                    class="component-library__token-chip"
                    variant="ghost"
                    size="sm"
                    :title="`复制插槽名 ${slotName}`"
                    @click="copySnippet(slotName)"
                  >
                    <code>{{ slotName }}</code>
                    <span v-if="copiedToken === slotName" class="component-library__copied-flag"
                      >已复制</span
                    >
                  </UiButton>
                </div>
              </div>

              <div v-if="selectedApi.parts.length" class="component-library__contract-row">
                <div class="component-library__contract-label">
                  <strong>CSS Parts</strong>
                  <span>{{ selectedApi.parts.length }}</span>
                </div>
                <div class="component-library__contract-chips">
                  <UiButton
                    v-for="partName in selectedApi.parts"
                    :key="partName"
                    class="component-library__token-chip"
                    variant="ghost"
                    size="sm"
                    :title="`复制 ::part(${partName})`"
                    @click="copySnippet(`::part(${partName})`)"
                  >
                    <code>::part({{ partName }})</code>
                    <span
                      v-if="copiedToken === `::part(${partName})`"
                      class="component-library__copied-flag"
                      >已复制</span
                    >
                  </UiButton>
                </div>
              </div>

              <div v-if="selectedApi.variables.length" class="component-library__contract-row">
                <div class="component-library__contract-label">
                  <strong>CSS Variables</strong>
                  <span>{{ selectedApi.variables.length }}</span>
                </div>
                <UiScrollbar
                  class="component-library__vars-scroll"
                  :x="false"
                  :y="true"
                  :size="6"
                  show-on-hover
                >
                  <div class="component-library__contract-chips">
                    <UiButton
                      v-for="variable in selectedApi.variables"
                      :key="variable"
                      class="component-library__token-chip"
                      variant="ghost"
                      size="sm"
                      :title="`复制 ${variable}`"
                      @click="copySnippet(variable)"
                    >
                      <code>{{ variable }}</code>
                      <span v-if="copiedToken === variable" class="component-library__copied-flag"
                        >已复制</span
                      >
                    </UiButton>
                  </div>
                </UiScrollbar>
              </div>
            </div>
          </section>
        </main>
      </UiScrollbar>
    </div>
  </div>
</template>

<style lang="scss" scoped src="./component_library.scss"></style>
