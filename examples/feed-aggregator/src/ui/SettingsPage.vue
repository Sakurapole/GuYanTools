<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import type { AggregatorStore } from '../store';
import {
  MAX_REFRESH_INTERVAL_MINUTES,
  SOURCE_COLORS,
  type FeedSource,
  type HtmlExtractMode,
  type SortMode,
  type SourceKind,
  type TestScrapeResult,
} from '../types';
import { formatDateTime, stableHash } from '../parsers/text';
import type { FeedRule } from '../types';
import { previewFeedBackup } from '../backup';
import Icon from './Icon.vue';

const props = defineProps<{
  store: AggregatorStore;
  initialTab?: 'sources' | 'preferences' | 'rules' | 'data';
  initialEditSourceId?: string;
  onOpenSource?: (sourceId: string) => void;
  onOpenHome?: () => void;
}>();

type SettingsTab = 'sources' | 'preferences' | 'rules' | 'data';
const activeTab = ref<SettingsTab>(props.initialTab ?? 'sources');
const editingId = ref<string>('');
const formError = ref('');
const formNotice = ref('');
const testing = ref(false);
const saving = ref(false);
const testResult = ref<TestScrapeResult | null>(null);

const draft = reactive({
  name: '',
  kind: 'rss' as SourceKind,
  url: '',
  siteUrl: '',
  category: '技术资讯',
  folder: '',
  color: SOURCE_COLORS[0] as string,
  enabled: true,
  refreshIntervalMinutes: '',
  description: '',
  userAgent: '',
  requestHeadersText: '',
  queryParamsText: '',
  nextUrlPath: '',
  nextSelector: '',
  maxPages: '1',
  htmlMode: 'selector' as HtmlExtractMode,
  listSelector: '',
  titleSelector: '',
  linkSelector: '',
  linkAttr: 'href',
  summarySelector: '',
  timeSelector: '',
  authorSelector: '',
  includePattern: '',
  excludePattern: '',
  itemsPath: '',
  titlePath: 'title',
  linkPath: 'url',
  linkTemplate: '',
  summaryPath: '',
  timePath: '',
  authorPath: '',
  mediaPath: '',
});

const prefForm = reactive({
  fetchTimeoutSec: props.store.state.preferences.fetchTimeoutSec,
  maxItemsPerSource: props.store.state.preferences.maxItemsPerSource,
  pageSize: props.store.state.preferences.pageSize,
  defaultSort: props.store.state.preferences.defaultSort as SortMode,
  showExcerpt: props.store.state.preferences.showExcerpt,
  markReadOnOpen: props.store.state.preferences.markReadOnOpen,
});

const transferText = ref('');
const transferNotice = ref('');
const transferError = ref('');
const backupPreview = ref<ReturnType<typeof previewFeedBackup> | null>(null);
const ruleDraft = reactive<FeedRule>({
  id: '',
  name: '',
  enabled: true,
  includeKeywords: [],
  excludeKeywords: [],
  notify: true,
  star: false,
  important: true,
});
const ruleIncludeText = ref('');
const ruleExcludeText = ref('');

function resetRuleDraft() {
  ruleDraft.id = '';
  ruleDraft.name = '';
  ruleDraft.enabled = true;
  ruleDraft.sourceId = undefined;
  ruleDraft.includeKeywords = [];
  ruleDraft.excludeKeywords = [];
  ruleDraft.notify = true;
  ruleDraft.star = false;
  ruleDraft.important = true;
  ruleDraft.tag = undefined;
  ruleIncludeText.value = '';
  ruleExcludeText.value = '';
}

function editRule(rule: FeedRule) {
  Object.assign(ruleDraft, rule);
  ruleIncludeText.value = rule.includeKeywords.join(', ');
  ruleExcludeText.value = rule.excludeKeywords.join(', ');
  activeTab.value = 'rules';
}

async function saveRuleDraft() {
  const name = ruleDraft.name.trim();
  if (!name) return;
  await props.store.saveRule({
    ...ruleDraft,
    id: ruleDraft.id || `rule-${stableHash(`${name}|${Date.now()}`)}`,
    name,
    includeKeywords: ruleIncludeText.value
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean),
    excludeKeywords: ruleExcludeText.value
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean),
  });
  resetRuleDraft();
}

watch(
  () => props.store.state.preferences,
  (next) => {
    prefForm.fetchTimeoutSec = next.fetchTimeoutSec;
    prefForm.maxItemsPerSource = next.maxItemsPerSource;
    prefForm.pageSize = next.pageSize;
    prefForm.defaultSort = next.defaultSort;
    prefForm.showExcerpt = next.showExcerpt;
    prefForm.markReadOnOpen = next.markReadOnOpen;
  },
  { deep: true }
);

function resetDraft() {
  editingId.value = '';
  formError.value = '';
  formNotice.value = '';
  testResult.value = null;
  draft.name = '';
  draft.kind = 'rss';
  draft.url = '';
  draft.siteUrl = '';
  draft.category = '技术资讯';
  draft.folder = '';
  draft.color = SOURCE_COLORS[props.store.state.sources.length % SOURCE_COLORS.length];
  draft.enabled = true;
  draft.refreshIntervalMinutes = '';
  draft.description = '';
  draft.userAgent = '';
  draft.requestHeadersText = '';
  draft.queryParamsText = '';
  draft.nextUrlPath = '';
  draft.nextSelector = '';
  draft.maxPages = '1';
  draft.htmlMode = 'selector';
  draft.listSelector = '';
  draft.titleSelector = '';
  draft.linkSelector = '';
  draft.linkAttr = 'href';
  draft.summarySelector = '';
  draft.timeSelector = '';
  draft.authorSelector = '';
  draft.includePattern = '';
  draft.excludePattern = '';
  draft.itemsPath = '';
  draft.titlePath = 'title';
  draft.linkPath = 'url';
  draft.linkTemplate = '';
  draft.summaryPath = '';
  draft.timePath = '';
  draft.authorPath = '';
}

function loadSourceIntoDraft(source: FeedSource) {
  editingId.value = source.id;
  formError.value = '';
  formNotice.value = '';
  testResult.value = null;
  draft.name = source.name;
  draft.kind = source.kind;
  draft.url = source.url;
  draft.siteUrl = source.siteUrl ?? '';
  draft.category = source.category;
  draft.folder = source.folder ?? '';
  draft.color = source.color;
  draft.enabled = source.enabled;
  draft.refreshIntervalMinutes = source.refreshIntervalMinutes?.toString() ?? '';
  draft.description = source.description ?? '';
  draft.userAgent = source.userAgent ?? '';
  draft.requestHeadersText = JSON.stringify(source.request?.headers ?? {}, null, 2);
  draft.queryParamsText = JSON.stringify(source.request?.queryParams ?? {}, null, 2);
  draft.nextUrlPath = source.request?.pagination?.nextUrlPath ?? '';
  draft.nextSelector = source.request?.pagination?.nextSelector ?? '';
  draft.maxPages = String(source.request?.pagination?.maxPages ?? 1);
  draft.htmlMode = source.htmlConfig?.mode ?? 'selector';
  draft.listSelector = source.htmlConfig?.listSelector ?? '';
  draft.titleSelector = source.htmlConfig?.titleSelector ?? '';
  draft.linkSelector = source.htmlConfig?.linkSelector ?? '';
  draft.linkAttr = source.htmlConfig?.linkAttr ?? 'href';
  draft.summarySelector = source.htmlConfig?.summarySelector ?? '';
  draft.timeSelector = source.htmlConfig?.timeSelector ?? '';
  draft.authorSelector = source.htmlConfig?.authorSelector ?? '';
  draft.includePattern = source.htmlConfig?.includePattern ?? '';
  draft.excludePattern = source.htmlConfig?.excludePattern ?? '';
  draft.itemsPath = source.jsonConfig?.itemsPath ?? '';
  draft.titlePath = source.jsonConfig?.titlePath ?? 'title';
  draft.linkPath = source.jsonConfig?.linkPath ?? '';
  draft.linkTemplate = source.jsonConfig?.linkTemplate ?? '';
  draft.summaryPath = source.jsonConfig?.summaryPath ?? '';
  draft.timePath = source.jsonConfig?.timePath ?? '';
  draft.authorPath = source.jsonConfig?.authorPath ?? '';
  draft.mediaPath = source.jsonConfig?.mediaPath ?? '';
  activeTab.value = 'sources';
}

watch(
  () => props.initialEditSourceId,
  (sourceId) => {
    if (!sourceId) return;
    const found = props.store.state.sources.find((s) => s.id === sourceId);
    if (found) loadSourceIntoDraft(found);
  },
  { immediate: true }
);

function applyAutoExtractTemplate() {
  resetDraft();
  draft.kind = 'web-html';
  draft.htmlMode = 'auto';
  draft.category = '网页抓取';
  formNotice.value = '已载入模板「任意网页智能抓取模板」，请输入名称和网址。';
}

function buildSourcePayload() {
  let requestHeaders: Record<string, string> | undefined;
  let queryParams: Record<string, string> | undefined;
  try {
    const parsedHeaders = draft.requestHeadersText.trim()
      ? JSON.parse(draft.requestHeadersText)
      : {};
    const parsedParams = draft.queryParamsText.trim() ? JSON.parse(draft.queryParamsText) : {};
    if (!parsedHeaders || typeof parsedHeaders !== 'object' || Array.isArray(parsedHeaders))
      throw new Error('请求头必须是 JSON 对象');
    if (!parsedParams || typeof parsedParams !== 'object' || Array.isArray(parsedParams))
      throw new Error('查询参数必须是 JSON 对象');
    requestHeaders = Object.fromEntries(
      Object.entries(parsedHeaders).map(([key, value]) => [key, String(value)])
    );
    queryParams = Object.fromEntries(
      Object.entries(parsedParams).map(([key, value]) => [key, String(value)])
    );
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : '请求配置 JSON 无效');
  }
  return {
    id: editingId.value || undefined,
    name: draft.name,
    kind: draft.kind,
    url: draft.url,
    siteUrl: draft.siteUrl || undefined,
    category: draft.category,
    folder: draft.folder || undefined,
    color: draft.color,
    enabled: draft.enabled,
    refreshIntervalMinutes: draft.refreshIntervalMinutes.trim()
      ? Number(draft.refreshIntervalMinutes)
      : undefined,
    description: draft.description || undefined,
    userAgent: draft.userAgent || undefined,
    request: {
      headers: requestHeaders,
      queryParams,
      pagination: {
        nextUrlPath: draft.nextUrlPath || undefined,
        nextSelector: draft.nextSelector || undefined,
        maxPages: Math.max(1, Math.min(10, Number(draft.maxPages) || 1)),
      },
    },
    htmlConfig:
      draft.kind === 'web-html'
        ? {
            mode: draft.htmlMode,
            listSelector: draft.listSelector || undefined,
            titleSelector: draft.titleSelector || undefined,
            linkSelector: draft.linkSelector || undefined,
            linkAttr: draft.linkAttr || 'href',
            summarySelector: draft.summarySelector || undefined,
            timeSelector: draft.timeSelector || undefined,
            authorSelector: draft.authorSelector || undefined,
            includePattern: draft.includePattern || undefined,
            excludePattern: draft.excludePattern || undefined,
          }
        : undefined,
    jsonConfig:
      draft.kind === 'web-json'
        ? {
            itemsPath: draft.itemsPath || '',
            titlePath: draft.titlePath || 'title',
            linkPath: draft.linkPath || undefined,
            linkTemplate: draft.linkTemplate || undefined,
            summaryPath: draft.summaryPath || undefined,
            timePath: draft.timePath || undefined,
            authorPath: draft.authorPath || undefined,
            mediaPath: draft.mediaPath || undefined,
          }
        : undefined,
  };
}

async function runTestScrape() {
  formError.value = '';
  formNotice.value = '';
  testing.value = true;
  testResult.value = null;
  try {
    const payload = buildSourcePayload();
    const res = await props.store.testSource(payload);
    testResult.value = res;
    if (res.ok && !draft.name.trim() && res.feedTitle) {
      draft.name = res.feedTitle;
    }
  } finally {
    testing.value = false;
  }
}

async function handleSaveSource(fetchAfterSave = false) {
  formError.value = '';
  formNotice.value = '';
  saving.value = true;
  try {
    const isNew = !editingId.value;
    const saved = await props.store.saveSource(buildSourcePayload());
    editingId.value = saved.id;
    formNotice.value = isNew
      ? `已新增信息源「${saved.name}」，左侧已为其生成专属页面。`
      : `已保存信息源「${saved.name}」的修改。`;
    if (fetchAfterSave) {
      await props.store.refreshSource(saved.id);
    }
  } catch (error) {
    formError.value = error instanceof Error ? error.message : String(error);
  } finally {
    saving.value = false;
  }
}

async function handleDeleteSource(sourceId: string) {
  await props.store.deleteSource(sourceId);
  if (editingId.value === sourceId) {
    resetDraft();
  }
}

async function handleSavePreferences() {
  await props.store.updatePreferences({
    fetchTimeoutSec: Number(prefForm.fetchTimeoutSec),
    maxItemsPerSource: Number(prefForm.maxItemsPerSource),
    pageSize: Number(prefForm.pageSize),
    defaultSort: prefForm.defaultSort,
    showExcerpt: prefForm.showExcerpt,
    markReadOnOpen: prefForm.markReadOnOpen,
  });
}

function handleExportJson() {
  transferError.value = '';
  const backup = props.store.exportConfigJson();
  transferText.value = backup.slice(0, 7600);
  backupPreview.value = previewFeedBackup(backup);
  if (props.store.hasPermission('system.clipboard')) {
    void props.store.api.system.writeClipboardText(backup).then(
      () => {
        transferNotice.value = '完整 JSON 备份已复制到剪贴板，文本区显示预览。';
      },
      () => {
        transferNotice.value = 'JSON 备份已生成，文本区显示前 7600 个字符。';
      }
    );
  } else {
    transferNotice.value = '缺少 system.clipboard 权限，文本区显示前 7600 个字符。';
  }
}

function handleExportOpml() {
  transferError.value = '';
  transferText.value = props.store.exportOpml();
  transferNotice.value = '已生成 OPML 2.0 订阅清单（包含所有 RSS 源），请复制保存。';
}

function handlePreviewBackup() {
  try {
    backupPreview.value = previewFeedBackup(transferText.value);
    transferError.value = '';
  } catch (error) {
    backupPreview.value = null;
    transferError.value = error instanceof Error ? error.message : String(error);
  }
}

async function handlePasteJsonBackup() {
  if (!props.store.hasPermission('system.clipboard')) {
    transferError.value = '需要 system.clipboard 权限才能从剪贴板读取备份。';
    return;
  }
  const value = await props.store.api.system.requestClipboardText();
  if (!value) {
    transferError.value = '剪贴板中没有可用文本。';
    return;
  }
  transferText.value = value.slice(0, 7600);
  try {
    backupPreview.value = previewFeedBackup(value);
    transferError.value = '';
    transferNotice.value = '已读取剪贴板中的 JSON 备份，请选择合并导入或覆盖导入。';
  } catch (error) {
    backupPreview.value = null;
    transferError.value = error instanceof Error ? error.message : String(error);
  }
}

async function handleImportJson() {
  transferError.value = '';
  transferNotice.value = '';
  backupPreview.value = null;
  try {
    const res = await props.store.importConfigJson(transferText.value);
    transferNotice.value = `JSON 导入成功：新增 ${res.added} 个信息源，更新 ${res.updated} 个。`;
  } catch (error) {
    transferError.value = error instanceof Error ? error.message : String(error);
  }
}

async function handleReplaceImportJson() {
  transferError.value = '';
  transferNotice.value = '';
  backupPreview.value = null;
  try {
    const res = await props.store.importConfigJson(transferText.value, 'replace');
    transferNotice.value = `JSON 覆盖导入完成：新增 ${res.added} 个信息源，更新 ${res.updated} 个。`;
  } catch (error) {
    transferError.value = error instanceof Error ? error.message : String(error);
  }
}

async function handleImportOpml() {
  transferError.value = '';
  transferNotice.value = '';
  backupPreview.value = null;
  try {
    const count = await props.store.importOpml(transferText.value);
    transferNotice.value = `OPML 导入成功：新增 ${count} 个 RSS 订阅源。`;
  } catch (error) {
    transferError.value = error instanceof Error ? error.message : String(error);
  }
}

function kindLabel(kind: SourceKind): string {
  return kind === 'rss' ? 'RSS' : kind === 'web-html' ? '网页抓取' : 'JSON';
}

function formatDuration(durationMs?: number): string {
  if (!Number.isFinite(durationMs)) return '';
  if ((durationMs ?? 0) < 1000) return `${Math.max(1, Math.round(durationMs ?? 0))} ms`;
  return `${((durationMs ?? 0) / 1000).toFixed(1)} s`;
}

function eventValue(event: Event): string {
  return String((event.target as { value?: unknown } | null)?.value ?? '');
}

function eventNumber(event: Event, fallback: number): number {
  const n = Number((event.target as { value?: unknown } | null)?.value);
  return Number.isFinite(n) ? n : fallback;
}

function eventChecked(event: Event): boolean {
  return Boolean((event.target as { checked?: unknown } | null)?.checked);
}
</script>

<template>
  <div class="fa-page">
    <header class="fa-page-head">
      <div class="fa-page-head__info">
        <h2>信息源与抓取设置</h2>
      </div>

      <div class="fa-actions">
        <gt-button
          v-if="onOpenHome"
          class="fa-btn"
          data-action-key="settings-back-home"
          @click="onOpenHome()"
        >
          <Icon name="home" slot="prefix" />
          <span>返回聚合主页</span>
        </gt-button>
      </div>
    </header>

    <div class="fa-tabs">
      <gt-tabs
        :value="activeTab"
        variant="line"
        size="sm"
        data-action-key="settings-tabs"
        aria-label="设置分栏"
        @change="activeTab = eventValue($event) as SettingsTab"
      >
        <option value="sources">信息源管理 ({{ store.state.sources.length }})</option>
        <option value="preferences">抓取与阅读偏好</option>
        <option value="rules">关键词规则 ({{ store.state.rules.length }})</option>
        <option value="data">导入导出与缓存</option>
      </gt-tabs>
    </div>

    <gt-scrollbar :key="activeTab" class="fa-settings-body" size="6" x="false" smooth-wheel="true">
      <div class="fa-settings-content">
        <div v-if="activeTab === 'sources'" class="fa-settings-grid">
          <gt-card class="fa-card fa-card--sources">
            <header slot="header" class="fa-card__head">
              <h3>已配置信息源</h3>
              <gt-button
                class="fa-btn"
                variant="primary"
                size="sm"
                data-action-key="settings-new-source"
                @click="resetDraft()"
              >
                <Icon name="plus" slot="prefix" />
                <span>新建信息源</span>
              </gt-button>
            </header>
            <div class="fa-card__content">
              <div class="fa-presets">
                <span class="fa-presets__label">快捷模板</span>
                <gt-button
                  class="fa-btn"
                  data-action-key="data-preview-json"
                  :disabled="!transferText.trim()"
                  @click="handlePreviewBackup"
                >
                  预览 JSON 备份
                </gt-button>
                <gt-button
                  class="fa-btn"
                  variant="secondary"
                  size="sm"
                  data-action-key="preset-generic-web-auto"
                  @click="applyAutoExtractTemplate"
                >
                  <Icon name="plus" slot="prefix" />
                  <span>任意网页智能抓取模板</span>
                </gt-button>
              </div>

              <gt-scrollbar
                v-if="store.state.sources.length"
                class="fa-source-manage-scroll"
                x="false"
                size="6"
                smooth-wheel="true"
              >
                <ul class="fa-source-manage-list">
                  <li
                    v-for="src in store.state.sources"
                    :key="src.id"
                    class="fa-source-row"
                    :class="{ 'is-editing': editingId === src.id }"
                  >
                    <div class="fa-source-row__info">
                      <div class="fa-source-row__title">
                        <span class="fa-dot" :style="{ backgroundColor: src.color }" />
                        <strong>{{ src.name }}</strong>
                        <gt-badge class="fa-badge">{{ kindLabel(src.kind) }}</gt-badge>
                        <span class="fa-muted">{{ src.category }}</span>
                      </div>
                      <p class="fa-url-inline" :title="src.url">{{ src.url }}</p>
                      <p class="fa-source-row__sub">
                        <span>缓存 {{ store.totalCountBySource.value[src.id] ?? 0 }} 条</span>
                        <span v-if="src.lastFetchedAt"
                          >同步于 {{ formatDateTime(src.lastFetchedAt) }}</span
                        >
                        <span v-if="src.lastError" class="fa-text-danger">同步异常</span>
                        <span v-if="src.refreshIntervalMinutes && src.enabled">
                          每 {{ src.refreshIntervalMinutes }} 分钟更新
                        </span>
                        <span v-if="src.lastDurationMs">
                          耗时 {{ formatDuration(src.lastDurationMs) }}
                        </span>
                        <span v-if="src.lastFetchedCount !== undefined">
                          解析 {{ src.lastFetchedCount }} 条，新增 {{ src.lastAddedCount ?? 0 }} 条
                        </span>
                        <span v-if="(src.consecutiveFailures ?? 0) > 0" class="fa-text-danger">
                          连续失败 {{ src.consecutiveFailures ?? 0 }} 次
                        </span>
                      </p>
                    </div>
                    <div class="fa-source-row__ops">
                      <gt-button
                        class="fa-btn"
                        size="sm"
                        :data-action-key="'toggle-source-' + src.id"
                        :aria-pressed="src.enabled"
                        @click="store.toggleSourceEnabled(src.id)"
                      >
                        {{ src.enabled ? '已启用' : '已停用' }}
                      </gt-button>
                      <gt-button
                        v-if="onOpenSource"
                        class="fa-btn"
                        size="sm"
                        :data-action-key="'visit-source-' + src.id"
                        @click="onOpenSource(src.id)"
                      >
                        打开页面
                      </gt-button>
                      <gt-button
                        class="fa-btn"
                        size="sm"
                        :data-action-key="'edit-source-' + src.id"
                        @click="loadSourceIntoDraft(src)"
                      >
                        编辑
                      </gt-button>
                      <gt-button
                        class="fa-btn"
                        variant="danger"
                        size="sm"
                        :data-action-key="'delete-source-' + src.id"
                        @click="handleDeleteSource(src.id)"
                      >
                        删除
                      </gt-button>
                    </div>
                  </li>
                </ul>
              </gt-scrollbar>
              <p v-else class="fa-muted">暂无信息源。可新建信息源或从模板开始。</p>
            </div>
          </gt-card>

          <gt-card class="fa-card">
            <header slot="header" class="fa-card__head">
              <div>
                <h3>{{ editingId ? '编辑信息源' : '新增信息源' }}</h3>
                <p class="fa-muted">输入订阅地址或配置网站抓取规则。</p>
              </div>
              <gt-button
                v-if="editingId"
                class="fa-btn"
                size="sm"
                data-action-key="settings-cancel-edit"
                @click="resetDraft()"
              >
                切回新建
              </gt-button>
            </header>
            <div class="fa-card__content">
              <div class="fa-form">
                <div class="fa-form-row">
                  <label class="fa-field">
                    <span>信息源类型</span>
                    <gt-select
                      class="fa-field-control"
                      :value="draft.kind"
                      data-action-key="form-kind"
                      @change="draft.kind = eventValue($event) as SourceKind"
                    >
                      <option value="rss" :selected="draft.kind === 'rss'">
                        RSS / Atom / JSON Feed 订阅
                      </option>
                      <option value="web-html" :selected="draft.kind === 'web-html'">
                        信息网站网页抓取（HTML）
                      </option>
                      <option value="web-json" :selected="draft.kind === 'web-json'">
                        信息网站接口抓取（JSON API）
                      </option>
                    </gt-select>
                  </label>
                  <label class="fa-field">
                    <span>信息源名称</span>
                    <gt-input
                      class="fa-field-control"
                      :value="draft.name"
                      data-action-key="form-name"
                      placeholder="例如：阮一峰博客 / Hacker News"
                      @input="draft.name = eventValue($event)"
                    />
                  </label>
                </div>

                <label class="fa-field">
                  <span>目标 URL（公网 http/https 地址）</span>
                  <gt-input
                    class="fa-field-control"
                    :value="draft.url"
                    data-action-key="form-url"
                    placeholder="https://example.com/feed.xml 或 https://example.com/news"
                    @input="draft.url = eventValue($event)"
                  />
                </label>

                <div class="fa-form-row">
                  <label class="fa-field">
                    <span>所属分组</span>
                    <gt-input
                      class="fa-field-control"
                      :value="draft.category"
                      data-action-key="form-category"
                      placeholder="技术周刊 / 科技热榜 / 设计"
                      @input="draft.category = eventValue($event)"
                    />
                  </label>
                  <label class="fa-field">
                    <span>来源文件夹（可选）</span>
                    <gt-input
                      class="fa-field-control"
                      :value="draft.folder"
                      data-action-key="form-folder"
                      placeholder="工作 / 阅读 / 研究"
                      @input="draft.folder = eventValue($event)"
                    />
                  </label>
                  <label class="fa-field">
                    <span>主站地址（可选，用于「访问原站」）</span>
                    <gt-input
                      class="fa-field-control"
                      :value="draft.siteUrl"
                      data-action-key="form-site-url"
                      placeholder="https://example.com/"
                      @input="draft.siteUrl = eventValue($event)"
                    />
                  </label>
                </div>

                <div class="fa-form-row">
                  <div class="fa-field">
                    <span>标识色</span>
                    <div class="fa-color-row">
                      <gt-button
                        v-for="color in SOURCE_COLORS"
                        :key="color"
                        class="fa-color-swatch"
                        :aria-pressed="draft.color === color"
                        :style="{ backgroundColor: color }"
                        :aria-label="'颜色 ' + color"
                        :data-action-key="'color-' + color.slice(1)"
                        @click="draft.color = color"
                      />
                    </div>
                  </div>
                  <gt-checkbox
                    :checked="draft.enabled"
                    data-action-key="form-enabled"
                    @change="draft.enabled = eventChecked($event)"
                    label="启用并参与主页聚合"
                  />
                </div>

                <label class="fa-field">
                  <span>定时更新间隔（分钟）</span>
                  <gt-input
                    class="fa-field-control"
                    type="number"
                    min="1"
                    :max="MAX_REFRESH_INTERVAL_MINUTES"
                    step="1"
                    :value="draft.refreshIntervalMinutes"
                    data-action-key="form-refresh-interval"
                    placeholder="留空时关闭"
                    @input="draft.refreshIntervalMinutes = eventValue($event)"
                  />
                </label>

                <label class="fa-field">
                  <span>备注说明（可选）</span>
                  <gt-input
                    class="fa-field-control"
                    :value="draft.description"
                    data-action-key="form-description"
                    placeholder="简短描述该信息源的内容方向"
                    @input="draft.description = eventValue($event)"
                  />
                </label>

                <div class="fa-subpanel">
                  <h4>请求配置</h4>
                  <div class="fa-form-grid">
                    <label class="fa-field">
                      <span>允许的请求头 JSON</span>
                      <gt-textarea
                        class="fa-field-control"
                        :value="draft.requestHeadersText"
                        data-action-key="form-request-headers"
                        rows="3"
                        placeholder='{"Accept-Language":"zh-CN"}'
                        @input="draft.requestHeadersText = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>查询参数 JSON</span>
                      <gt-textarea
                        class="fa-field-control"
                        :value="draft.queryParamsText"
                        data-action-key="form-query-params"
                        rows="3"
                        placeholder='{"page":"1"}'
                        @input="draft.queryParamsText = eventValue($event)"
                      />
                    </label>
                  </div>
                  <div class="fa-form-grid">
                    <label class="fa-field">
                      <span>下一页 URL 路径（JSON）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.nextUrlPath"
                        data-action-key="form-next-url-path"
                        placeholder="例如：next.url"
                        @input="draft.nextUrlPath = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>下一页选择器（HTML）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.nextSelector"
                        data-action-key="form-next-selector"
                        placeholder="例如：a.next"
                        @input="draft.nextSelector = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>最大分页数</span>
                      <gt-input
                        class="fa-field-control"
                        type="number"
                        min="1"
                        max="10"
                        :value="draft.maxPages"
                        data-action-key="form-max-pages"
                        @input="draft.maxPages = eventValue($event)"
                      />
                    </label>
                  </div>
                  <label class="fa-field">
                    <span>User-Agent（可选）</span>
                    <gt-input
                      class="fa-field-control"
                      :value="draft.userAgent"
                      data-action-key="form-user-agent"
                      placeholder="留空使用宿主默认值"
                      @input="draft.userAgent = eventValue($event)"
                    />
                  </label>
                </div>

                <div v-if="draft.kind === 'web-html'" class="fa-subpanel">
                  <h4>HTML 网页抓取规则</h4>
                  <label class="fa-field">
                    <span>提取模式</span>
                    <gt-select
                      class="fa-field-control"
                      :value="draft.htmlMode"
                      data-action-key="form-html-mode"
                      @change="draft.htmlMode = eventValue($event) as HtmlExtractMode"
                    >
                      <option value="selector" :selected="draft.htmlMode === 'selector'">
                        CSS 选择器规则（精准匹配列表结构）
                      </option>
                      <option value="auto" :selected="draft.htmlMode === 'auto'">
                        智能自动提取（无需选择器，自动识别文章链接与 RSS）
                      </option>
                    </gt-select>
                  </label>

                  <div v-if="draft.htmlMode === 'selector'" class="fa-form-grid">
                    <label class="fa-field">
                      <span>列表项容器选择器（listSelector）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.listSelector"
                        data-action-key="form-html-list"
                        placeholder="例如：tr.athing 或 article.post"
                        @input="draft.listSelector = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>标题选择器（titleSelector）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.titleSelector"
                        data-action-key="form-html-title"
                        placeholder="例如：.titleline > a 或 h2"
                        @input="draft.titleSelector = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>链接选择器（linkSelector）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.linkSelector"
                        data-action-key="form-html-link"
                        placeholder="默认取第一个 a 标签"
                        @input="draft.linkSelector = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>链接属性（linkAttr）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.linkAttr"
                        data-action-key="form-html-link-attr"
                        placeholder="默认 href"
                        @input="draft.linkAttr = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>摘要选择器（summarySelector，可选）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.summarySelector"
                        data-action-key="form-html-summary"
                        placeholder="例如：p.excerpt 或 .sitestr"
                        @input="draft.summarySelector = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>时间 / 作者选择器（可选）</span>
                      <div class="fa-inline-pair">
                        <gt-input
                          class="fa-field-control"
                          :value="draft.timeSelector"
                          data-action-key="form-html-time"
                          aria-label="时间选择器"
                          placeholder="时间，如 time"
                          @input="draft.timeSelector = eventValue($event)"
                        />
                        <gt-input
                          class="fa-field-control"
                          :value="draft.authorSelector"
                          data-action-key="form-html-author"
                          aria-label="作者选择器"
                          placeholder="作者，如 .author"
                          @input="draft.authorSelector = eventValue($event)"
                        />
                      </div>
                    </label>
                  </div>

                  <div class="fa-form-row">
                    <label class="fa-field">
                      <span>仅保留匹配正则（可选）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.includePattern"
                        data-action-key="form-html-include"
                        placeholder="例如：AI|Rust|前端"
                        @input="draft.includePattern = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>排除匹配正则（可选）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.excludePattern"
                        data-action-key="form-html-exclude"
                        placeholder="例如：广告|招聘"
                        @input="draft.excludePattern = eventValue($event)"
                      />
                    </label>
                  </div>
                </div>

                <div v-if="draft.kind === 'web-json'" class="fa-subpanel">
                  <h4>JSON 接口字段映射</h4>
                  <div class="fa-form-grid">
                    <label class="fa-field">
                      <span>数组路径（itemsPath，根数组留空）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.itemsPath"
                        data-action-key="form-json-items"
                        placeholder="例如：hits 或 data.list"
                        @input="draft.itemsPath = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>标题字段（titlePath）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.titlePath"
                        data-action-key="form-json-title"
                        placeholder="例如：title"
                        @input="draft.titlePath = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>链接字段（linkPath）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.linkPath"
                        data-action-key="form-json-link"
                        placeholder="例如：url 或 html_url"
                        @input="draft.linkPath = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>备用链接模板（linkTemplate）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.linkTemplate"
                        data-action-key="form-json-template"
                        placeholder="例如：https://site.com/item/{{id}}"
                        @input="draft.linkTemplate = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>摘要字段（summaryPath，可选）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.summaryPath"
                        data-action-key="form-json-summary"
                        placeholder="例如：content 或 description"
                        @input="draft.summaryPath = eventValue($event)"
                      />
                    </label>
                    <label class="fa-field">
                      <span>时间 / 作者字段（可选）</span>
                      <div class="fa-inline-pair">
                        <gt-input
                          class="fa-field-control"
                          :value="draft.timePath"
                          data-action-key="form-json-time"
                          aria-label="时间字段"
                          placeholder="如 created_at"
                          @input="draft.timePath = eventValue($event)"
                        />
                        <gt-input
                          class="fa-field-control"
                          :value="draft.authorPath"
                          data-action-key="form-json-author"
                          aria-label="作者字段"
                          placeholder="如 member.username"
                          @input="draft.authorPath = eventValue($event)"
                        />
                      </div>
                    </label>
                    <label class="fa-field">
                      <span>图片或附件字段（mediaPath，可选）</span>
                      <gt-input
                        class="fa-field-control"
                        :value="draft.mediaPath"
                        data-action-key="form-json-media"
                        placeholder="例如：image.url 或 attachments"
                        @input="draft.mediaPath = eventValue($event)"
                      />
                    </label>
                  </div>
                </div>

                <p v-if="formError" class="fa-notice fa-notice--error" role="alert">
                  {{ formError }}
                </p>
                <p v-if="formNotice" class="fa-notice fa-notice--ok" role="status">
                  {{ formNotice }}
                </p>

                <div class="fa-actions">
                  <gt-button
                    class="fa-btn"
                    data-action-key="form-test-scrape"
                    :disabled="testing"
                    @click="runTestScrape"
                  >
                    <Icon name="bolt" slot="prefix" />
                    <span>{{ testing ? '测试抓取中…' : '立即测试抓取' }}</span>
                  </gt-button>
                  <gt-button
                    class="fa-btn"
                    variant="primary"
                    data-action-key="form-save"
                    :disabled="saving"
                    @click="handleSaveSource(false)"
                  >
                    <Icon name="check" slot="prefix" />
                    <span>{{ editingId ? '保存修改' : '添加信息源' }}</span>
                  </gt-button>
                  <gt-button
                    class="fa-btn"
                    data-action-key="form-save-and-fetch"
                    :disabled="saving"
                    @click="handleSaveSource(true)"
                  >
                    <Icon name="refresh" slot="prefix" />
                    <span>保存并立即同步</span>
                  </gt-button>
                </div>

                <div v-if="testResult" class="fa-test-box">
                  <div class="fa-test-box__head">
                    <strong>{{ testResult.ok ? '测试抓取成功' : '测试抓取失败' }}</strong>
                    <span v-if="testResult.ok">
                      HTTP {{ testResult.statusCode }} · 解析到 {{ testResult.totalCount }} 条内容
                    </span>
                  </div>
                  <p v-if="testResult.error" class="fa-text-danger">{{ testResult.error }}</p>
                  <p v-if="testResult.discoveredFeeds.length" class="fa-muted">
                    检测到网页内置订阅源：{{
                      testResult.discoveredFeeds.map((f) => f.url).join('、')
                    }}
                  </p>
                  <ul v-if="testResult.preview.length" class="fa-preview-list">
                    <li v-for="(row, idx) in testResult.preview" :key="idx">
                      <strong>{{ row.title }}</strong>
                      <span class="fa-url-inline">{{ row.url }}</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </gt-card>
        </div>

        <gt-card v-else-if="activeTab === 'rules'" class="fa-card fa-card--narrow">
          <header slot="header" class="fa-card__head"><h3>关键词规则</h3></header>
          <div class="fa-card__content">
            <div class="fa-form-row">
              <label class="fa-field"
                ><span>规则名称</span
                ><gt-input
                  :value="ruleDraft.name"
                  data-action-key="rule-name"
                  @input="ruleDraft.name = eventValue($event)"
              /></label>
              <label class="fa-field"
                ><span>包含关键词（逗号分隔）</span
                ><gt-input
                  :value="ruleIncludeText"
                  data-action-key="rule-include"
                  @input="ruleIncludeText = eventValue($event)"
              /></label>
            </div>
            <label class="fa-field"
              ><span>排除关键词（逗号分隔）</span
              ><gt-input
                :value="ruleExcludeText"
                data-action-key="rule-exclude"
                @input="ruleExcludeText = eventValue($event)"
            /></label>
            <div class="fa-actions">
              <gt-checkbox
                :checked="ruleDraft.notify"
                label="命中后通知"
                @change="ruleDraft.notify = eventChecked($event)"
              />
              <gt-checkbox
                :checked="ruleDraft.star"
                label="自动收藏"
                @change="ruleDraft.star = eventChecked($event)"
              />
              <gt-checkbox
                :checked="ruleDraft.important"
                label="标为重点"
                @change="ruleDraft.important = eventChecked($event)"
              />
            </div>
            <gt-button
              class="fa-btn"
              variant="primary"
              data-action-key="rule-save"
              @click="saveRuleDraft"
              >保存规则</gt-button
            >
            <ul class="fa-source-manage-list">
              <li v-for="rule in store.state.rules" :key="rule.id" class="fa-source-row">
                <div class="fa-source-row__info">
                  <strong>{{ rule.name }}</strong><span class="fa-muted">{{
                    rule.includeKeywords.join('、') || '任意内容'
                  }}</span>
                </div>
                <div class="fa-source-row__ops">
                  <gt-button class="fa-btn" size="sm" @click="editRule(rule)">编辑</gt-button
                  ><gt-button
                    class="fa-btn"
                    size="sm"
                    variant="danger"
                    @click="store.deleteRule(rule.id)"
                    >删除</gt-button
                  >
                </div>
              </li>
            </ul>
          </div>
        </gt-card>

        <gt-card v-else-if="activeTab === 'preferences'" class="fa-card fa-card--narrow">
          <header slot="header" class="fa-card__head">
            <div>
              <h3>抓取与阅读偏好</h3>
              <p class="fa-muted">调整抓取超时、缓存数量和文章列表的默认显示方式。</p>
            </div>
          </header>
          <div class="fa-card__content">
            <div class="fa-form">
              <div class="fa-form-row">
                <label class="fa-field">
                  <span>单次抓取超时（秒，3–60）</span>
                  <gt-input
                    class="fa-field-control"
                    :value="prefForm.fetchTimeoutSec"
                    type="number"
                    min="3"
                    max="60"
                    data-action-key="pref-timeout"
                    @input="
                      prefForm.fetchTimeoutSec = eventNumber($event, prefForm.fetchTimeoutSec)
                    "
                  />
                </label>
                <label class="fa-field">
                  <span>单源最多保留条数（10–200）</span>
                  <gt-input
                    class="fa-field-control"
                    :value="prefForm.maxItemsPerSource"
                    type="number"
                    min="10"
                    max="200"
                    data-action-key="pref-max-items"
                    @input="
                      prefForm.maxItemsPerSource = eventNumber($event, prefForm.maxItemsPerSource)
                    "
                  />
                </label>
              </div>

              <div class="fa-form-row">
                <label class="fa-field">
                  <span>每页展示条数（6–24）</span>
                  <gt-input
                    class="fa-field-control"
                    :value="prefForm.pageSize"
                    type="number"
                    min="6"
                    max="24"
                    data-action-key="pref-page-size"
                    @input="prefForm.pageSize = eventNumber($event, prefForm.pageSize)"
                  />
                </label>
                <label class="fa-field">
                  <span>默认排序方式</span>
                  <gt-select
                    class="fa-field-control"
                    :value="prefForm.defaultSort"
                    data-action-key="pref-default-sort"
                    @change="prefForm.defaultSort = eventValue($event) as SortMode"
                  >
                    <option value="newest" :selected="prefForm.defaultSort === 'newest'">
                      最新发布优先
                    </option>
                    <option
                      value="unread-first"
                      :selected="prefForm.defaultSort === 'unread-first'"
                    >
                      未读优先
                    </option>
                    <option value="source" :selected="prefForm.defaultSort === 'source'">
                      按来源分组
                    </option>
                  </gt-select>
                </label>
              </div>

              <gt-checkbox
                :checked="prefForm.showExcerpt"
                data-action-key="pref-show-excerpt"
                @change="prefForm.showExcerpt = eventChecked($event)"
                label="在文章流列表中显示内容摘要"
              />
              <gt-checkbox
                :checked="prefForm.markReadOnOpen"
                data-action-key="pref-mark-read-on-open"
                @change="prefForm.markReadOnOpen = eventChecked($event)"
                label="打开文章时自动标记为已读"
              />

              <div class="fa-actions">
                <gt-button
                  class="fa-btn"
                  variant="primary"
                  data-action-key="pref-save"
                  @click="handleSavePreferences"
                >
                  <Icon name="check" slot="prefix" />
                  <span>保存偏好设置</span>
                </gt-button>
                <gt-button
                  class="fa-btn"
                  data-action-key="pref-reset"
                  @click="store.resetPreferences()"
                >
                  恢复默认设置
                </gt-button>
              </div>
            </div>
          </div>
        </gt-card>

        <gt-card v-else class="fa-card fa-card--narrow">
          <header slot="header" class="fa-card__head">
            <div>
              <h3>导入导出与数据维护</h3>
              <p class="fa-muted">
                支持 OPML 2.0 迁移 RSS 订阅，或用 JSON 完整备份所有网站抓取规则。
              </p>
            </div>
          </header>
          <div class="fa-card__content">
            <div class="fa-form">
              <div class="fa-actions">
                <gt-button
                  class="fa-btn"
                  data-action-key="data-export-json"
                  @click="handleExportJson"
                >
                  导出完整 JSON
                </gt-button>
                <gt-button
                  class="fa-btn"
                  data-action-key="data-export-opml"
                  @click="handleExportOpml"
                >
                  导出 OPML (RSS)
                </gt-button>
                <gt-button
                  class="fa-btn"
                  data-action-key="data-paste-json"
                  @click="handlePasteJsonBackup"
                >
                  从剪贴板读取 JSON
                </gt-button>
                <gt-button
                  class="fa-btn"
                  variant="primary"
                  data-action-key="data-import-json"
                  :disabled="!transferText.trim()"
                  @click="handleImportJson"
                >
                  导入 JSON 配置
                </gt-button>
                <gt-button
                  class="fa-btn"
                  variant="danger"
                  data-action-key="data-replace-import-json"
                  :disabled="!transferText.trim()"
                  @click="handleReplaceImportJson"
                >
                  覆盖导入 JSON
                </gt-button>
                <gt-button
                  class="fa-btn"
                  variant="primary"
                  data-action-key="data-import-opml"
                  :disabled="!transferText.trim()"
                  @click="handleImportOpml"
                >
                  导入 OPML 订阅
                </gt-button>
              </div>

              <label class="fa-field">
                <span>配置 / OPML 文本区</span>
                <gt-textarea
                  class="fa-field-control"
                  :value="transferText"
                  rows="8"
                  data-action-key="data-transfer-text"
                  placeholder="点击上方「导出」生成备份文本，或粘贴 OPML / JSON 内容后点击「导入」…"
                  @input="transferText = eventValue($event)"
                />
              </label>

              <div v-if="backupPreview" class="fa-test-box">
                <strong>备份预览</strong>
                <span
                  >版本 {{ backupPreview.version }} · {{ backupPreview.sourceCount }} 个信息源 ·
                  {{ backupPreview.itemCount }} 篇文章</span
                >
                <span
                  >规则 {{ backupPreview.ruleCount }} 条 · 保存视图
                  {{ backupPreview.viewCount }} 个</span
                >
                <span v-if="backupPreview.hasPreferences || backupPreview.hasLayout"
                  >包含偏好和布局状态</span
                >
              </div>

              <p v-if="transferError" class="fa-notice fa-notice--error" role="alert">
                {{ transferError }}
              </p>
              <p v-if="transferNotice" class="fa-notice fa-notice--ok" role="status">
                {{ transferNotice }}
              </p>

              <hr class="fa-divider" />

              <div class="fa-actions">
                <gt-button
                  class="fa-btn"
                  variant="danger"
                  data-action-key="data-clear-cache"
                  @click="store.clearCachedItems()"
                >
                  <Icon name="trash" slot="prefix" />
                  <span>清空已缓存文章</span>
                </gt-button>
              </div>
            </div>
          </div>
        </gt-card>
      </div>
    </gt-scrollbar>
  </div>
</template>
