<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import UiButton from '@/windows/main/components/ui/UiButton.vue';
import UiIconButton from '@/windows/main/components/ui/UiIconButton.vue';
import UiInput from '@/windows/main/components/ui/UiInput.vue';
import UiScrollbar from '@/windows/main/components/ui/UiScrollbar.vue';
import PluginActionIcon from './PluginActionIcon.vue';
import {
  buildDocMarkdownExport,
  parsePluginDoc,
  searchPluginDocs,
  type DocPage,
} from './plugin_docs_content';
import gettingStartedSource from '../../../../../../docs/desktop/plugin-development/GETTING_STARTED.md?raw';
import developmentSource from '../../../../../../docs/desktop/plugin-development/DEVELOPMENT.md?raw';
import referenceSource from '../../../../../../docs/desktop/plugin-development/API_REFERENCE.md?raw';
import exampleSource from '../../../../../../examples/hello-plugin/README.md?raw';
import fullGuideSource from '../../../../../../docs/desktop/plugin-development/FULL_GUIDE.md?raw';
import rustSource from '../../../../../../docs/desktop/plugin-development/RUST.md?raw';
import marketplaceSource from '../../../../../../docs/desktop/plugin-development/MARKETPLACE.md?raw';
import desktopWidgetsSource from '../../../../../../docs/desktop/DesktopComponents/plugin-api.md?raw';

const docs: DocPage[] = [
  parsePluginDoc({
    id: 'start',
    label: '入门指南',
    badge: 'Quick Start',
    description: '从仓库准备、构建最小示例到使用 CLI 创建并调试你的第一个桌面端插件。',
    source: gettingStartedSource,
  }),
  parsePluginDoc({
    id: 'development',
    label: '开发流程',
    badge: 'Workflow',
    description: '掌握 Manifest 清单声明、沙箱 Worker 握手、权限审批与打包交付链路。',
    source: developmentSource,
  }),
  parsePluginDoc({
    id: 'rust',
    label: 'Rust 原生插件',
    badge: 'Rust CLI',
    description: '用 Slint 计数器练习创建、安装、热更新和发布原生插件。',
    source: rustSource,
  }),
  parsePluginDoc({
    id: 'marketplace',
    label: '市场发布与安装',
    badge: 'Marketplace',
    description: '构建和签名发行包、审核投稿、验证下载，以及将本地安装切换到市场。',
    source: marketplaceSource,
  }),
  parsePluginDoc({
    id: 'desktop-widgets',
    label: '桌面组件',
    badge: 'Desktop',
    description: '用资源监视、专注计数和歌词窗口学习声明、授权、固定与回收桌面组件。',
    source: desktopWidgetsSource,
  }),
  parsePluginDoc({
    id: 'reference',
    label: 'API 参考',
    badge: 'SDK & UI',
    description: '速查 window.pluginAPI 宿主原语、对应权限、错误码与共享组件库接入方式。',
    source: referenceSource,
  }),
  parsePluginDoc({
    id: 'complete',
    label: '完整指南',
    badge: 'Full Guide',
    description: '系统化参考手册，完整覆盖运行模型、贡献点、安全隐私边界与本地排错策略。',
    source: fullGuideSource,
  }),
  parsePluginDoc({
    id: 'example',
    label: '示例项目',
    badge: 'Hello Plugin',
    description: '结合真实 hybrid 示例工程，对照 UI、Worker 命令、存储与受控网络调用。',
    source: exampleSource,
  }),
];

const totalSectionCount = docs.reduce((sum, doc) => sum + doc.sections.length, 0);

function resolveDocId(value: unknown): string {
  const candidate = typeof value === 'string' ? value.trim() : '';
  return docs.some((doc) => doc.id === candidate) ? candidate : docs[0].id;
}

function formatSectionIndex(index: number): string {
  return String(index).padStart(2, '0');
}

function formatSectionTitle(title: string): string {
  return title.replace(/^\d+\.\s+/, '').trim() || title;
}

const route = useRoute();
const router = useRouter();

const activeDocId = ref<string>(resolveDocId(route.query.doc));
const activeSectionId = ref<string>('');
const query = ref('');
const scrollProgress = ref(0);
const searchInput = ref<InstanceType<typeof UiInput> | null>(null);
const contentPane = ref<HTMLElement | null>(null);
const contentScrollbar = ref<InstanceType<typeof UiScrollbar> | null>(null);
const copiedPage = ref(false);
const copiedBlockId = ref('');
const statusMessage = ref('');

let copyPageTimer: ReturnType<typeof setTimeout> | undefined;
let copyBlockTimer: ReturnType<typeof setTimeout> | undefined;
let spyLockTimer: ReturnType<typeof setTimeout> | undefined;
let isSpyLocked = false;

const activeDocIndex = computed(() =>
  Math.max(
    0,
    docs.findIndex((doc) => doc.id === activeDocId.value)
  )
);
const activeDoc = computed<DocPage>(() => docs[activeDocIndex.value] ?? docs[0]);
const hasSections = computed(() => activeDoc.value.sections.length > 0);
const heroIntroBlocks = computed(() => (hasSections.value ? activeDoc.value.introBlocks : []));
const articleSections = computed(() => {
  if (hasSections.value) {
    return activeDoc.value.sections;
  }
  if (!activeDoc.value.introBlocks.length) {
    return [];
  }
  return [
    {
      id: `${activeDoc.value.id}-overview`,
      index: 0,
      title: '',
      markdown: activeDoc.value.intro,
      blocks: activeDoc.value.introBlocks,
    },
  ];
});
const prevDoc = computed<DocPage | null>(() =>
  activeDocIndex.value > 0 ? docs[activeDocIndex.value - 1] : null
);
const nextDoc = computed<DocPage | null>(() =>
  activeDocIndex.value < docs.length - 1 ? docs[activeDocIndex.value + 1] : null
);
const normalizedQuery = computed(() => query.value.trim().toLocaleLowerCase());
const searchResults = computed(() => searchPluginDocs(docs, query.value));

function syncRouteDocQuery(docId: string): void {
  const current = typeof route.query.doc === 'string' ? route.query.doc : '';
  if (route.path === '/plugins/docs' && current === docId) return;
  void router.replace({
    path: '/plugins/docs',
    query: { ...route.query, doc: docId },
  });
}

function lockScrollSpyTemporarily(): void {
  isSpyLocked = true;
  if (spyLockTimer) clearTimeout(spyLockTimer);
  spyLockTimer = setTimeout(() => {
    isSpyLocked = false;
  }, 480);
}

function updateScrollSpy(): void {
  const viewport = contentScrollbar.value?.viewportRef;
  if (!viewport) return;

  const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  scrollProgress.value =
    maxScroll > 0 ? Math.min(100, Math.max(0, Math.round((viewport.scrollTop / maxScroll) * 100))) : 0;

  if (isSpyLocked) return;

  const sections = activeDoc.value.sections;
  if (!sections.length) {
    activeSectionId.value = '';
    return;
  }

  const viewportTop = viewport.getBoundingClientRect().top;
  if (maxScroll > 0 && viewport.scrollTop >= maxScroll - 24) {
    activeSectionId.value = sections[sections.length - 1].id;
    return;
  }

  let currentId = sections[0].id;
  for (const section of sections) {
    const el = document.getElementById(section.id);
    if (!el) continue;
    const relativeTop = el.getBoundingClientRect().top - viewportTop;
    if (relativeTop <= 116) {
      currentId = section.id;
    } else {
      break;
    }
  }
  activeSectionId.value = currentId;
}

async function selectDoc(docId: string, sectionId?: string): Promise<void> {
  const resolvedId = resolveDocId(docId);
  const docChanged = activeDocId.value !== resolvedId;
  activeDocId.value = resolvedId;
  syncRouteDocQuery(resolvedId);

  const targetDoc = docs.find((doc) => doc.id === resolvedId) ?? docs[0];
  activeSectionId.value = sectionId ?? targetDoc.sections[0]?.id ?? '';
  if (query.value) query.value = '';

  await nextTick();
  if (sectionId) {
    const viewport = contentScrollbar.value?.viewportRef ?? contentPane.value;
    const section = document.getElementById(sectionId);
    if (viewport && section) {
      lockScrollSpyTemporarily();
      const top =
        viewport.scrollTop + section.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 18;
      await contentScrollbar.value?.scrollTo({
        top: Math.max(0, top),
        behavior: docChanged ? 'auto' : 'smooth',
      });
    }
  } else {
    scrollProgress.value = 0;
    await contentScrollbar.value?.scrollTo({ top: 0, behavior: 'auto' });
  }
  await contentScrollbar.value?.refresh();
  updateScrollSpy();
}

async function scrollToTop(): Promise<void> {
  lockScrollSpyTemporarily();
  activeSectionId.value = activeDoc.value.sections[0]?.id ?? '';
  scrollProgress.value = 0;
  await contentScrollbar.value?.scrollTo({ top: 0, behavior: 'smooth' });
}

function clearSearch(): void {
  query.value = '';
  searchInput.value?.focus();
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

async function copyPage(): Promise<void> {
  try {
    await navigator.clipboard.writeText(buildDocMarkdownExport(activeDoc.value));
    copiedPage.value = true;
    statusMessage.value = `已复制《${activeDoc.value.title}》Markdown 源码`;
    if (copyPageTimer) clearTimeout(copyPageTimer);
    copyPageTimer = setTimeout(() => {
      copiedPage.value = false;
    }, 1800);
  } catch {
    statusMessage.value = '复制失败，请检查剪贴板权限';
  }
}

async function copyCodeBlock(blockId: string, rawCode: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(rawCode);
    copiedBlockId.value = blockId;
    statusMessage.value = '代码片段已复制到剪贴板';
    if (copyBlockTimer) clearTimeout(copyBlockTimer);
    copyBlockTimer = setTimeout(() => {
      copiedBlockId.value = '';
    }, 1600);
  } catch {
    statusMessage.value = '复制失败，请检查剪贴板权限';
  }
}

watch(
  () => route.query.doc,
  (value) => {
    const resolved = resolveDocId(value);
    if (activeDocId.value !== resolved) {
      activeDocId.value = resolved;
      activeSectionId.value =
        docs.find((doc) => doc.id === resolved)?.sections[0]?.id ?? '';
      scrollProgress.value = 0;
      void nextTick(async () => {
        await contentScrollbar.value?.scrollTo({ top: 0, behavior: 'auto' });
        await contentScrollbar.value?.refresh();
        updateScrollSpy();
      });
    }
  }
);

onMounted(() => {
  activeSectionId.value = activeDoc.value.sections[0]?.id ?? '';
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (copyPageTimer) clearTimeout(copyPageTimer);
  if (copyBlockTimer) clearTimeout(copyBlockTimer);
  if (spyLockTimer) clearTimeout(spyLockTimer);
});
</script>

<template>
  <div class="plugin-docs">
    <header class="plugin-docs__header">
      <div class="plugin-docs__brand">
        <span class="plugin-docs__brand-mark" aria-hidden="true">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
            <rect
              x="3.5"
              y="3.5"
              width="7.5"
              height="7.5"
              rx="1.8"
              stroke="currentColor"
              stroke-width="1.9"
            />
            <rect
              x="13"
              y="3.5"
              width="7.5"
              height="7.5"
              rx="1.8"
              stroke="currentColor"
              stroke-width="1.9"
            />
            <rect
              x="3.5"
              y="13"
              width="7.5"
              height="7.5"
              rx="1.8"
              stroke="currentColor"
              stroke-width="1.9"
            />
            <path
              d="M16.75 13.5v6.5M13.5 16.75H20"
              stroke="currentColor"
              stroke-width="1.9"
              stroke-linecap="round"
            />
          </svg>
        </span>
        <div class="plugin-docs__brand-copy">
          <div class="plugin-docs__brand-title-row">
            <h1>插件开发文档</h1>
            <span class="plugin-docs__version-pill">API 1.0</span>
            <span class="plugin-docs__version-pill">Schema 1.1</span>
          </div>
          <p>GuYanTools · Plugin SDK &amp; Sandbox Guide</p>
        </div>
      </div>

      <div class="plugin-docs__header-actions">
        <UiButton
          class="plugin-docs__header-btn"
          variant="ghost"
          size="sm"
          @click="router.push('/components/gt-button?version=web-component')"
        >
          <template #prefix>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect
                x="3"
                y="3"
                width="8"
                height="8"
                rx="1.5"
                stroke="currentColor"
                stroke-width="1.9"
              />
              <rect
                x="13"
                y="3"
                width="8"
                height="8"
                rx="1.5"
                stroke="currentColor"
                stroke-width="1.9"
              />
              <rect
                x="3"
                y="13"
                width="8"
                height="8"
                rx="1.5"
                stroke="currentColor"
                stroke-width="1.9"
              />
              <rect
                x="13"
                y="13"
                width="8"
                height="8"
                rx="1.5"
                stroke="currentColor"
                stroke-width="1.9"
              />
            </svg>
          </template>
          组件库
        </UiButton>
        <UiButton
          class="plugin-docs__demo-btn"
          variant="primary"
          size="sm"
          @click="router.push('/plugins/docs/demo')"
        >
          <template #prefix>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M7 5.5v13l11-6.5-11-6.5Z"
                stroke="currentColor"
                stroke-width="2"
                stroke-linejoin="round"
              />
            </svg>
          </template>
          运行完整示例
        </UiButton>
        <UiButton
          class="plugin-docs__header-btn"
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

    <div class="plugin-docs__layout">
      <aside class="plugin-docs__sidebar" aria-label="文档目录">
        <div class="plugin-docs__sidebar-top">
          <UiInput
            ref="searchInput"
            v-model="query"
            size="sm"
            class="plugin-docs__search"
            placeholder="搜索文档或 API…"
            aria-label="搜索插件开发文档"
          >
            <template #prefix>
              <svg
                class="plugin-docs__input-icon"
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
                class="plugin-docs__search-clear"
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
              <kbd v-else class="plugin-docs__shortcut">Ctrl K</kbd>
            </template>
          </UiInput>

          <div class="plugin-docs__sidebar-summary">
            <span>{{ normalizedQuery ? '搜索命中' : '全部文档' }}</span>
            <span class="plugin-docs__sidebar-count">
              {{
                normalizedQuery
                  ? `${searchResults.length} 项`
                  : `${docs.length} 篇 · ${totalSectionCount} 节`
              }}
            </span>
          </div>
        </div>

        <UiScrollbar
          class="plugin-docs__sidebar-scroll"
          :x="false"
          :y="true"
          :show-on-hover="true"
          :size="6"
        >
          <nav class="plugin-docs__navigation" aria-label="插件开发文档章节">
            <template v-if="normalizedQuery">
              <div v-if="searchResults.length === 0" class="plugin-docs__no-results">
                <strong>未找到匹配的章节</strong>
                <span>试试搜索 manifest、permissions、Worker 或 commands 等关键词</span>
                <UiButton variant="secondary" size="sm" @click="clearSearch">清空搜索</UiButton>
              </div>
              <div v-else class="plugin-docs__search-list">
                <UiButton
                  v-for="hit in searchResults"
                  :key="hit.key"
                  variant="ghost"
                  size="sm"
                  class="plugin-docs__search-result"
                  @click="selectDoc(hit.doc.id, hit.section?.id)"
                >
                  <div class="plugin-docs__search-card">
                    <div class="plugin-docs__search-card-head">
                      <span class="plugin-docs__search-card-title">{{
                        formatSectionTitle(hit.title)
                      }}</span>
                      <span class="plugin-docs__search-card-doc">{{ hit.doc.label }}</span>
                    </div>
                    <span v-if="hit.snippet" class="plugin-docs__search-card-snippet">{{
                      hit.snippet
                    }}</span>
                  </div>
                </UiButton>
              </div>
            </template>

            <template v-else>
              <div
                v-for="doc in docs"
                :key="doc.id"
                class="plugin-docs__nav-group"
                :class="{ 'is-current': activeDocId === doc.id }"
              >
                <UiButton
                  variant="ghost"
                  size="sm"
                  class="plugin-docs__doc-btn"
                  :class="{ 'is-current': activeDocId === doc.id }"
                  :aria-current="activeDocId === doc.id ? 'page' : undefined"
                  @click="selectDoc(doc.id)"
                >
                  <div class="plugin-docs__doc-btn-inner">
                    <span class="plugin-docs__doc-icon" aria-hidden="true">
                      <svg
                        v-if="doc.id === 'start'"
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                      >
                        <path
                          d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"
                          stroke="currentColor"
                          stroke-width="1.9"
                          stroke-linejoin="round"
                        />
                      </svg>
                      <svg
                        v-else-if="doc.id === 'development'"
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                      >
                        <path
                          d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"
                          stroke="currentColor"
                          stroke-width="1.9"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                      <svg
                        v-else-if="doc.id === 'reference'"
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                      >
                        <path
                          d="M4 6h16M4 12h16M4 18h10"
                          stroke="currentColor"
                          stroke-width="1.9"
                          stroke-linecap="round"
                        />
                      </svg>
                      <svg
                        v-else-if="doc.id === 'complete'"
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                      >
                        <path
                          d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5v-13Z"
                          stroke="currentColor"
                          stroke-width="1.9"
                          stroke-linejoin="round"
                        />
                        <path
                          d="M4 17.5h16"
                          stroke="currentColor"
                          stroke-width="1.9"
                        />
                      </svg>
                      <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none">
                        <path
                          d="M7 5.5v13l11-6.5-11-6.5Z"
                          stroke="currentColor"
                          stroke-width="1.9"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </span>
                    <span class="plugin-docs__doc-copy">
                      <span class="plugin-docs__doc-label">{{ doc.label }}</span>
                      <span class="plugin-docs__doc-badge">{{ doc.badge }}</span>
                    </span>
                    <span v-if="doc.sections.length" class="plugin-docs__doc-trailing">
                      <span class="plugin-docs__doc-count">{{ doc.sections.length }}</span>
                      <svg
                        class="plugin-docs__doc-chevron"
                        :class="{ 'is-open': activeDocId === doc.id }"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="m9 6 6 6-6 6"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </span>
                  </div>
                </UiButton>

                <div
                  v-if="doc.sections.length && activeDocId === doc.id"
                  class="plugin-docs__section-list"
                >
                  <UiButton
                    v-for="section in doc.sections"
                    :key="section.id"
                    variant="ghost"
                    size="sm"
                    class="plugin-docs__section-btn"
                    :class="{
                      'is-active': activeDocId === doc.id && activeSectionId === section.id,
                    }"
                    @click="selectDoc(doc.id, section.id)"
                  >
                    <div class="plugin-docs__section-btn-inner">
                      <span class="plugin-docs__section-title">{{
                        formatSectionTitle(section.title)
                      }}</span>
                      <span
                        v-if="activeDocId === doc.id && activeSectionId === section.id"
                        class="plugin-docs__section-dot"
                        aria-hidden="true"
                      />
                    </div>
                  </UiButton>
                </div>
              </div>
            </template>
          </nav>
        </UiScrollbar>
      </aside>

      <UiScrollbar
        ref="contentScrollbar"
        class="plugin-docs__content-scroll"
        :x="false"
        :y="true"
        :show-on-hover="true"
        :size="6"
        @scroll="updateScrollSpy"
      >
        <main ref="contentPane" class="plugin-docs__content" tabindex="-1">
          <article class="plugin-docs__article">
            <header class="plugin-docs__hero">
              <div class="plugin-docs__hero-top">
                <div class="plugin-docs__breadcrumbs">
                  <span>插件平台</span>
                  <span class="plugin-docs__meta-sep">/</span>
                  <span>插件开发文档</span>
                  <span class="plugin-docs__meta-sep">/</span>
                  <span class="plugin-docs__breadcrumb-current">{{ activeDoc.label }}</span>
                </div>
                <UiButton
                  class="plugin-docs__copy-page-btn"
                  variant="ghost"
                  size="sm"
                  @click="copyPage"
                >
                  <template #prefix>
                    <PluginActionIcon :name="copiedPage ? 'check' : 'copy'" />
                  </template>
                  {{ copiedPage ? '已复制 Markdown' : '复制整页' }}
                </UiButton>
              </div>

              <h2>{{ activeDoc.title }}</h2>

              <div class="plugin-docs__hero-meta">
                <span class="plugin-docs__meta-chip plugin-docs__meta-chip--accent">{{
                  activeDoc.badge
                }}</span>
                <span class="plugin-docs__meta-chip">
                  {{
                    activeDoc.sections.length
                      ? `${activeDoc.sections.length} 个章节`
                      : '概览文档'
                  }}
                </span>
                <span class="plugin-docs__meta-chip">约 {{ activeDoc.readingMinutes }} 分钟阅读</span>
              </div>

              <div v-if="heroIntroBlocks.length" class="plugin-docs__intro">
                <template v-for="block in heroIntroBlocks" :key="block.id">
                  <div
                    v-if="block.kind === 'html'"
                    class="plugin-docs__prose"
                    v-html="block.html"
                  />
                  <div v-else-if="block.kind === 'code'" class="plugin-docs__code-frame">
                    <div class="plugin-docs__code-bar">
                      <div class="plugin-docs__code-meta">
                        <span class="plugin-docs__code-lang">{{ block.langLabel }}</span>
                        <span class="plugin-docs__code-lines-count">{{ block.lineCount }} 行</span>
                      </div>
                      <UiButton
                        class="plugin-docs__code-copy"
                        variant="ghost"
                        size="sm"
                        @click="copyCodeBlock(block.id, block.raw)"
                      >
                        <template #prefix>
                          <PluginActionIcon :name="copiedBlockId === block.id ? 'check' : 'copy'" />
                        </template>
                        {{ copiedBlockId === block.id ? '已复制' : '复制' }}
                      </UiButton>
                    </div>
                    <UiScrollbar
                      class="plugin-docs__code-scroll"
                      :x="true"
                      :y="false"
                      :show-on-hover="true"
                      :size="6"
                    >
                      <div class="plugin-docs__code-body" role="region" :aria-label="`${block.langLabel} 代码块`">
                        <div
                          v-for="(lineHtml, index) in block.lines"
                          :key="index"
                          class="plugin-docs__code-line"
                        >
                          <span class="plugin-docs__code-ln" aria-hidden="true">{{
                            index + 1
                          }}</span>
                          <span class="plugin-docs__code-text" v-html="lineHtml" />
                        </div>
                      </div>
                    </UiScrollbar>
                  </div>
                  <div v-else class="plugin-docs__table-frame">
                    <UiScrollbar
                      class="plugin-docs__table-scroll"
                      :x="true"
                      :y="false"
                      :show-on-hover="true"
                      :size="6"
                    >
                      <div class="plugin-docs__table-body" v-html="block.html" />
                    </UiScrollbar>
                  </div>
                </template>
              </div>
              <p v-else-if="activeDoc.description" class="plugin-docs__hero-desc">
                {{ activeDoc.description }}
              </p>
            </header>

            <section
              v-for="section in articleSections"
              :id="section.id"
              :key="section.id"
              class="plugin-docs__section"
              :class="{ 'plugin-docs__section--standalone': section.index === 0 }"
            >
              <div v-if="section.index > 0" class="plugin-docs__section-head">
                <span class="plugin-docs__section-index">{{
                  formatSectionIndex(section.index)
                }}</span>
                <h3>{{ formatSectionTitle(section.title) }}</h3>
              </div>

              <div class="plugin-docs__section-blocks">
                <template v-for="block in section.blocks" :key="block.id">
                  <div
                    v-if="block.kind === 'html'"
                    class="plugin-docs__prose"
                    v-html="block.html"
                  />
                  <div v-else-if="block.kind === 'code'" class="plugin-docs__code-frame">
                    <div class="plugin-docs__code-bar">
                      <div class="plugin-docs__code-meta">
                        <span class="plugin-docs__code-lang">{{ block.langLabel }}</span>
                        <span class="plugin-docs__code-lines-count">{{ block.lineCount }} 行</span>
                      </div>
                      <UiButton
                        class="plugin-docs__code-copy"
                        variant="ghost"
                        size="sm"
                        @click="copyCodeBlock(block.id, block.raw)"
                      >
                        <template #prefix>
                          <PluginActionIcon :name="copiedBlockId === block.id ? 'check' : 'copy'" />
                        </template>
                        {{ copiedBlockId === block.id ? '已复制' : '复制' }}
                      </UiButton>
                    </div>
                    <UiScrollbar
                      class="plugin-docs__code-scroll"
                      :x="true"
                      :y="false"
                      :show-on-hover="true"
                      :size="6"
                    >
                      <div class="plugin-docs__code-body" role="region" :aria-label="`${block.langLabel} 代码块`">
                        <div
                          v-for="(lineHtml, index) in block.lines"
                          :key="index"
                          class="plugin-docs__code-line"
                        >
                          <span class="plugin-docs__code-ln" aria-hidden="true">{{
                            index + 1
                          }}</span>
                          <span class="plugin-docs__code-text" v-html="lineHtml" />
                        </div>
                      </div>
                    </UiScrollbar>
                  </div>
                  <div v-else class="plugin-docs__table-frame">
                    <UiScrollbar
                      class="plugin-docs__table-scroll"
                      :x="true"
                      :y="false"
                      :show-on-hover="true"
                      :size="6"
                    >
                      <div class="plugin-docs__table-body" v-html="block.html" />
                    </UiScrollbar>
                  </div>
                </template>
              </div>
            </section>

            <section v-if="activeDoc.id === 'example'" class="plugin-docs__action-card">
              <div class="plugin-docs__action-card-copy">
                <span class="plugin-docs__action-card-eyebrow">INTERACTIVE SANDBOX</span>
                <strong>在 PluginHost 沙箱中直接运行 Hello Plugin</strong>
                <p>
                  对照浏览全部 7 份工程源码，并在隔离的桌面沙箱中真实体验权限审批、Worker 命令与受控网络请求。
                </p>
              </div>
              <UiButton
                class="plugin-docs__action-cta"
                variant="primary"
                size="sm"
                @click="router.push('/plugins/docs/demo')"
              >
                打开完整项目示例
              </UiButton>
            </section>

            <section v-else-if="activeDoc.id === 'reference'" class="plugin-docs__action-card">
              <div class="plugin-docs__action-card-copy">
                <span class="plugin-docs__action-card-eyebrow">SHARED UI WORKBENCH</span>
                <strong>在组件库实时调试全部 40 个官方 UI 控件</strong>
                <p>
                  支持 Web Component、Vue 3 与 React 代码一键切换，并可在线调试属性与事件日志。
                </p>
              </div>
              <UiButton
                class="plugin-docs__action-cta"
                variant="primary"
                size="sm"
                @click="router.push('/components/gt-button?version=web-component')"
              >
                前往桌面端组件库
              </UiButton>
            </section>

            <nav class="plugin-docs__pager" aria-label="上一篇与下一篇文档">
              <UiButton
                v-if="prevDoc"
                variant="ghost"
                size="sm"
                class="plugin-docs__pager-btn"
                @click="selectDoc(prevDoc.id)"
              >
                <div class="plugin-docs__pager-copy">
                  <span class="plugin-docs__pager-kicker">← 上一篇</span>
                  <span class="plugin-docs__pager-title">{{ prevDoc.title }}</span>
                </div>
              </UiButton>
              <UiButton
                v-if="nextDoc"
                variant="ghost"
                size="sm"
                class="plugin-docs__pager-btn plugin-docs__pager-btn--next"
                @click="selectDoc(nextDoc.id)"
              >
                <div class="plugin-docs__pager-copy">
                  <span class="plugin-docs__pager-kicker">下一篇 →</span>
                  <span class="plugin-docs__pager-title">{{ nextDoc.title }}</span>
                </div>
              </UiButton>
            </nav>

            <footer class="plugin-docs__endnote">
              <span>文档内容直接从仓库 Markdown 源码渲染</span>
              <code>GuYanTools Plugin API 1.0 · Schema 1.1</code>
            </footer>
          </article>
        </main>
      </UiScrollbar>

      <aside class="plugin-docs__toc-pane" aria-label="本页目录与快捷操作">
        <UiScrollbar
          class="plugin-docs__toc-scroll"
          :x="false"
          :y="true"
          :show-on-hover="true"
          :size="6"
        >
          <div class="plugin-docs__toc">
            <div class="plugin-docs__toc-head">
              <p class="plugin-docs__toc-title">本页目录</p>
              <span class="plugin-docs__toc-progress-label">{{ scrollProgress }}%</span>
            </div>
            <div class="plugin-docs__progress-track" aria-hidden="true">
              <div
                class="plugin-docs__progress-bar"
                :style="{ width: `${scrollProgress}%` }"
              />
            </div>

            <div v-if="activeDoc.sections.length" class="plugin-docs__toc-list">
              <UiButton
                v-for="section in activeDoc.sections"
                :key="section.id"
                variant="ghost"
                size="sm"
                class="plugin-docs__toc-link"
                :class="{ 'is-active': activeSectionId === section.id }"
                @click="selectDoc(activeDoc.id, section.id)"
              >
                {{ formatSectionTitle(section.title) }}
              </UiButton>
            </div>
            <p v-else class="plugin-docs__toc-empty">
              当前文档为单页项目说明，可直接从下方进入沙箱示例或返回其他指南章节。
            </p>

            <div class="plugin-docs__toc-tools">
              <span class="plugin-docs__toc-tools-title">快捷操作</span>
              <UiButton
                class="plugin-docs__toc-tool-btn"
                variant="ghost"
                size="sm"
                @click="router.push('/plugins/docs/demo')"
              >
                <template #prefix>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M7 5.5v13l11-6.5-11-6.5Z"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linejoin="round"
                    />
                  </svg>
                </template>
                运行 Hello Plugin
              </UiButton>
              <UiButton
                class="plugin-docs__toc-tool-btn"
                variant="ghost"
                size="sm"
                @click="router.push('/components/gt-button?version=web-component')"
              >
                <template #prefix>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="3" y="3" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.9" />
                    <rect x="13" y="3" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.9" />
                    <rect x="3" y="13" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.9" />
                    <rect x="13" y="13" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.9" />
                  </svg>
                </template>
                打开组件库
              </UiButton>
              <UiButton
                class="plugin-docs__toc-tool-btn"
                variant="ghost"
                size="sm"
                @click="scrollToTop"
              >
                <template #prefix>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M12 19V5m0 0-5 5m5-5 5 5"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                </template>
                回到页面顶部
              </UiButton>
            </div>
          </div>
        </UiScrollbar>
      </aside>
    </div>

    <span class="plugin-docs__sr-only" role="status" aria-live="polite">{{ statusMessage }}</span>
  </div>
</template>

<style lang="scss" scoped src="./plugin_development_docs.scss"></style>
