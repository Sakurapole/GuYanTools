<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { nativeWindowActions, runWindowAction, type PanelAction } from './native_window_actions';
import { isBuiltinDesktop } from '@/contracts/desktop_widgets';
import { isBuiltinNativeFeature } from '@/contracts/builtin_native';
import type { NativeRuntimeHandleSummary } from '@/contracts/native_runtime';
import { useRouter } from 'vue-router';
import { registerPluginRoutes } from '../../routes/router';
import {
  getPluginStartupPage,
  supportsRuntimeStartup,
  supportsStandaloneWindow,
} from '@/contracts/plugin_host';
import { useGlobalStore } from '../../stores/global_store';
import { topbarHeight } from '../../constants/layout';
import type {
  InstalledPluginRecord,
  MarketplaceCacheRecord,
  MarketplacePluginSummary,
  PluginInstallPhase,
  PluginInstallProgress,
  PluginPageDescriptor,
  PluginDevSession,
  LocalPluginUpdateInfo,
} from '@/contracts/plugin_host';
import type { JobRecord } from '@/contracts/plugin_media';
import UiButton from '../../components/ui/UiButton.vue';
import UiDrawer from '../../components/ui/UiDrawer.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import UiDisclosure from '../../components/ui/UiDisclosure.vue';
import UiTagChip from '../../components/ui/UiTagChip.vue';
import UiTooltip from '../../components/ui/UiTooltip.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import PluginPagination from './PluginPagination.vue';
import PluginActionIcon from './PluginActionIcon.vue';
import { notifyError, notifySuccess } from '../../composables/useInAppNotification';
import PluginUninstallDialog from './PluginUninstallDialog.vue';
import type { PluginStateRetention } from '@/contracts/plugin_state_management';
import PluginPermissionDialog from './PluginPermissionDialog.vue';
import { getPluginPageDescriptors } from './plugin_page_links';
import { useBarStore } from '../../stores/bar_store';
import { syncRouteToPageTabs } from '../../route_tab_sync';
import PluginJobPanel from './PluginJobPanel.vue';
import type {
  MarketplaceOverview,
  MarketplaceRelease,
  MarketplaceInstallRequest,
} from '@/contracts/plugin_marketplace_management';
import PluginMarketplaceDetails from './PluginMarketplaceDetails.vue';
import PluginSettingsPanel from './PluginSettingsPanel.vue';
import PluginDebugPanel from './PluginDebugPanel.vue';
import { serializeApprovedPermissions } from './plugin_install_serialization';

const PluginWorkflowEditor = defineAsyncComponent(() => import('./PluginWorkflowEditor.vue'));
const PluginPlayground = defineAsyncComponent(() => import('./PluginPlayground.vue'));
type PluginTab = 'installed' | 'marketplace' | 'workflows' | 'playground';
type InstallMethod = 'npm' | 'local' | 'zip' | 'git';
type PluginViewMode = 'cards' | 'list';
type PluginStatusFilter = 'all' | 'enabled' | 'updatable' | 'disabled';
type PluginCategory = 'all' | 'devops' | 'productivity' | 'network';
type MarketplaceSort = 'catalog' | 'version' | 'name';
type PluginDetailTab = 'overview' | 'permissions' | 'changelog' | 'settings';

const DEFAULT_MARKETPLACE_ID = 'sakurapole';
const DEFAULT_MARKETPLACE_URL =
  'https://raw.githubusercontent.com/Sakurapole/guyantools-plugin-marketplace/main/catalog.json';
const DEFAULT_MARKETPLACE_REF = 'main';

const router = useRouter();
const globalStore = useGlobalStore();
const barStore = useBarStore();
const pendingUninstall = ref<InstalledPluginRecord | null>(null);

const activeTab = ref<PluginTab>('installed');
const viewMode = ref<PluginViewMode>('cards');
const installedPage = ref(1);
const installedPageSize = ref(12);
const marketplacePage = ref(1);
const marketplacePageSize = ref(12);
const drawerOffsetStyle = {
  '--gt-drawer-top-offset': `${topbarHeight}px`,
  '--gt-drawer-bottom-offset': '0px',
};
const statusFilter = ref<PluginStatusFilter>('all');
const categoryFilter = ref<PluginCategory>('all');
const marketplaceSort = ref<MarketplaceSort>('catalog');
const pluginDirectory = ref('');
const installedQuery = ref('');
const installDrawerVisible = ref(false);
const installMethod = ref<InstallMethod>('local');
const selectedPluginId = ref<string | null>(null);
const detailDrawerVisible = ref(false);
const detailTab = ref<PluginDetailTab>('overview');
const plugins = ref<InstalledPluginRecord[]>([]);
const pages = ref<PluginPageDescriptor[]>([]);
const localUpdates = ref<LocalPluginUpdateInfo[]>([]);
const marketplaces = ref<MarketplaceCacheRecord[]>([]);
const jobsByPlugin = ref<Record<string, JobRecord[]>>({});
const packageName = ref('');
const localPath = ref('');
const localDevPath = ref('');
const zipPath = ref('');
const gitUrl = ref('');
const gitRef = ref('');
const gitRefType = ref<'branch' | 'tag' | 'commit'>('tag');
const marketplaceQuery = ref('');
const marketplaceId = ref(DEFAULT_MARKETPLACE_ID);
const marketplaceUrl = ref(DEFAULT_MARKETPLACE_URL);
const marketplaceRef = ref(DEFAULT_MARKETPLACE_REF);
const overviews = ref<MarketplaceOverview[]>([]);
const marketSelection = ref<{ marketplaceId: string; pluginId: string } | null>(null);
const installSelection = ref<Omit<MarketplaceInstallRequest, 'approvedPermissions'> | null>(null);
const marketOverview = computed(() =>
  overviews.value.find((item) => item.marketplaceId === marketplaceId.value.trim())
);
const selectedMarket = computed(() =>
  overviews.value.find((item) => item.marketplaceId === marketSelection.value?.marketplaceId)
);
const selectedListing = computed(() =>
  selectedMarket.value?.listings.find((item) => item.pluginId === marketSelection.value?.pluginId)
);
const installedListing = computed(() => listingFor(selectedPlugin.value));
const isToolTab = computed(
  () => activeTab.value === 'workflows' || activeTab.value === 'playground'
);
let marketRead = 0;
async function readOverviews() {
  const ticket = ++marketRead;
  const results = await Promise.allSettled(
    marketplaces.value.map((item) =>
      window.pluginHostApi!.getMarketplaceOverview(item.marketplaceId)
    )
  );
  if (ticket !== marketRead) return;
  overviews.value = results.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : []
  );
  if (results.some((result) => result.status === 'rejected'))
    notifyError('部分市场目录不可用，请检查来源后重试。', '插件市场不可用');
}
function listingFor(plugin?: InstalledPluginRecord | null) {
  return overviews.value
    .find((item) => item.marketplaceId === plugin?.installSource.marketplaceId)
    ?.listings.find((item) => item.pluginId === plugin?.manifest.id);
}
const isBusy = ref(false);
const isMarketplaceRefreshing = ref(false);
const pendingMarketplacePlugin = ref<
  | (MarketplacePluginSummary & {
      approvedPermissions?: InstalledPluginRecord['approvedPermissions'];
    })
  | null
>(null);
const pendingPermissionPlugin = ref<InstalledPluginRecord | null>(null);
const permissionDialogPlugin = computed(
  () => pendingMarketplacePlugin.value ?? pendingPermissionPlugin.value
);
const permissionDialogMode = computed<'install' | 'approve'>(() =>
  pendingMarketplacePlugin.value ? 'install' : 'approve'
);
const permissionDialogRemote = computed(
  () =>
    Boolean(pendingMarketplacePlugin.value) ||
    pendingPermissionPlugin.value?.installSource.type === 'npm' ||
    pendingPermissionPlugin.value?.installSource.type === 'git' ||
    pendingPermissionPlugin.value?.installSource.type === 'marketplace'
);
const _pendingLocalInstall = ref<{
  type: 'package' | 'local' | 'git';
  value: string;
  ref?: string;
  refType?: 'branch' | 'tag' | 'commit';
} | null>(null);
const _pendingDeclaredPermissions = ref<import('@/contracts/plugin_host').PluginPermission[]>([]);
const _pendingPermissionTitle = ref('');
const installProgress = ref<PluginInstallProgress | null>(null);
const devSessions = ref<PluginDevSession[]>([]);
let activeMarketPluginId: string | undefined;
const debugPluginId = ref<string | null>(null);
let removeInstallProgressListener: (() => void) | undefined;

const enabledCount = computed(() => plugins.value.filter((plugin) => plugin.enabled).length);
const installProgressPercent = computed(() =>
  Math.round((installProgress.value?.progress ?? 0) * 100)
);
const installProgressLabel = computed(() =>
  installProgress.value ? installPhaseLabels[installProgress.value.phase] : ''
);
const marketplacePlugins = computed<MarketplaceRelease[]>(() => {
  const query = marketplaceQuery.value.trim().toLowerCase();
  return (marketOverview.value?.listings ?? [])
    .map(
      (item) =>
        item.releases.find((entry) => entry.version === item.recommended) ?? item.releases[0]
    )
    .filter(
      (plugin) =>
        !query ||
        [plugin.id, plugin.name, plugin.description ?? ''].some((value) =>
          value.toLowerCase().includes(query)
        )
    );
});
const marketplaceStatus = computed(() =>
  marketplaces.value.find((item) => item.marketplaceId === marketplaceId.value)
);
const sortedMarketplacePlugins = computed(() => {
  const result = [...marketplacePlugins.value];
  if (marketplaceSort.value === 'version')
    result.sort((a, b) => comparePluginVersions(b.version, a.version));
  if (marketplaceSort.value === 'name') result.sort((a, b) => a.name.localeCompare(b.name));
  return result;
});
const availableUpdates = computed(() =>
  plugins.value.filter(
    (plugin) =>
      (plugin.installSource.type === 'marketplace' && listingFor(plugin)?.updateAvailable) ||
      localUpdateFor(plugin.manifest.id)?.changed === true
  )
);
const availableUpdateIds = computed(
  () => new Set(availableUpdates.value.map((plugin) => plugin.manifest.id))
);
const filteredPlugins = computed(() => {
  const query = installedQuery.value.trim().toLowerCase();
  return plugins.value.filter(
    (plugin) =>
      (statusFilter.value === 'all' ||
        (statusFilter.value === 'updatable'
          ? availableUpdateIds.value.has(plugin.manifest.id)
          : plugin.enabled === (statusFilter.value === 'enabled'))) &&
      (categoryFilter.value === 'all' || getPluginCategory(plugin) === categoryFilter.value) &&
      (!query ||
        [
          plugin.manifest.id,
          plugin.manifest.displayName,
          plugin.manifest.description ?? '',
          ...(plugin.manifest.contributes?.desktopWidgets ?? []).flatMap((w) => [
            '桌面组件',
            w.title,
          ]),
        ].some((value) => value.toLowerCase().includes(query)))
  );
});
const paginatedPlugins = computed(() =>
  filteredPlugins.value.slice(
    (installedPage.value - 1) * installedPageSize.value,
    installedPage.value * installedPageSize.value
  )
);
const paginatedMarketplacePlugins = computed(() =>
  sortedMarketplacePlugins.value.slice(
    marketplacePage.value === 1 ? 1 : (marketplacePage.value - 1) * marketplacePageSize.value,
    marketplacePage.value * marketplacePageSize.value
  )
);
function marketAction(plugin: MarketplaceRelease) {
  if (plugin.compatibility === 'incompatible') return '查看兼容性';
  const current = plugins.value.find((record) => record.manifest.id === plugin.id);
  if (!current) return '查看详情';
  if (
    plugin.packageUrl &&
    ['local', 'zip'].includes(current.installSource.type) &&
    current.manifest.runtime === plugin.runtime &&
    current.manifest.trustLevel === plugin.trustLevel
  )
    return '切换到市场版';
  if (current.installSource.marketplaceId === marketOverview.value?.marketplaceId)
    return listingFor(current)?.updateAvailable ? '查看更新' : '已安装 · 版本';
  return '查看来源';
}
const mainTabs = computed(() => [
  { key: 'installed', label: `已安装插件 ${plugins.value.length}` },
  { key: 'marketplace', label: `插件市场 ${marketplacePlugins.value.length}` },
  { key: 'workflows', label: '工作流' },
  { key: 'playground', label: '试验场' },
]);
const categoryTabs = [
  { key: 'all', label: '全部' },
  { key: 'devops', label: '开发运维' },
  { key: 'productivity', label: '效率工具' },
  { key: 'network', label: '网络数据' },
];
const installMethodTabs = [
  { key: 'local', label: '本地' },
  { key: 'zip', label: 'ZIP' },
  { key: 'npm', label: 'NPM' },
  { key: 'git', label: 'Git' },
];
const detailTabs = computed(() => [
  { key: 'overview', label: '详情说明' },
  {
    key: 'permissions',
    label: `插件权限 (${selectedPlugin.value?.manifest.permissions.length ?? 0})`,
  },
  { key: 'changelog', label: '更新日志' },
  { key: 'settings', label: '插件设置' },
]);
const statusOptions = computed(() => [
  { value: 'all', label: `全部状态 (${plugins.value.length})` },
  { value: 'enabled', label: `已启用 (${enabledCount.value})` },
  { value: 'updatable', label: `待更新 (${availableUpdates.value.length})` },
  { value: 'disabled', label: `已停用 (${plugins.value.length - enabledCount.value})` },
]);
const gitRefOptions = [
  { value: 'tag', label: 'tag' },
  { value: 'branch', label: 'branch' },
  { value: 'commit', label: 'commit' },
];

function installSourceLabel(plugin: InstalledPluginRecord): string {
  switch (plugin.installSource.type) {
    case 'local':
      return '本地安装';
    case 'zip':
      return 'ZIP 安装';
    case 'npm':
      return 'NPM 安装';
    case 'git':
      return 'Git 安装';
    case 'marketplace':
      return '市场安装';
    case 'builtin':
      return isBuiltinNativeFeature(plugin) ? '内置功能' : '内置插件';
  }
}

function installSourceColor(type: InstalledPluginRecord['installSource']['type']): string {
  switch (type) {
    case 'marketplace':
      return 'var(--gt-color-primary)';
    case 'builtin':
      return 'var(--ui-state-success)';
    case 'git':
      return 'var(--ui-state-warning)';
    default:
      return 'var(--ui-text-muted)';
  }
}

function pluginStatusLabel(status: InstalledPluginRecord['status']): string {
  if (status === 'errored') return '运行异常';
  if (status === 'enabled') return '已启用';
  return '已停用';
}

function pluginStatusClass(status: InstalledPluginRecord['status']): string {
  if (status === 'errored') return 'plugin-state-badge--error';
  if (status === 'enabled') return 'plugin-state-badge--on';
  return 'plugin-state-badge--off';
}

const AVATAR_TONES = ['sky', 'teal', 'indigo', 'amber', 'violet'] as const;
type AvatarTone = (typeof AVATAR_TONES)[number];

function pluginAvatarTone(seed: string): AvatarTone {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function toggleMetricStatusFilter(target: 'enabled' | 'updatable'): void {
  statusFilter.value = statusFilter.value === target ? 'all' : target;
}

function setActiveTab(value: string): void {
  activeTab.value = value as PluginTab;
}

function setCategory(value: string): void {
  categoryFilter.value = value as PluginCategory;
}

function setStatus(value: string | number): void {
  statusFilter.value = value as PluginStatusFilter;
}

function setInstallMethod(value: string): void {
  installMethod.value = value as InstallMethod;
}

function setDetailTab(value: string): void {
  detailTab.value = value as PluginDetailTab;
}

function setGitRefType(value: string | number): void {
  gitRefType.value = value as 'branch' | 'tag' | 'commit';
}

watch([installedQuery, statusFilter, categoryFilter], () => {
  installedPage.value = 1;
});
watch([marketplaceQuery, marketplaceSort], () => {
  marketplacePage.value = 1;
});
watch(filteredPlugins, () => {
  installedPage.value = Math.min(
    installedPage.value,
    Math.max(1, Math.ceil(filteredPlugins.value.length / installedPageSize.value))
  );
});
watch(sortedMarketplacePlugins, () => {
  marketplacePage.value = Math.min(
    marketplacePage.value,
    Math.max(1, Math.ceil(sortedMarketplacePlugins.value.length / marketplacePageSize.value))
  );
});
const selectedPlugin = computed(
  () => plugins.value.find((plugin) => plugin.manifest.id === selectedPluginId.value) ?? null
);
const selectedDesktopTitles = computed(() =>
  selectedPlugin.value?.manifest.contributes?.desktopWidgets?.map((widget) => widget.title).join('、')
);
const selectedPluginPageOpenModes = computed(() =>
  (selectedPlugin.value?.manifest.contributes.pages ?? []).map((page) => ({
    pageId: page.id,
    title: page.title,
    policy: page.openMode ?? 'main',
  }))
);

function comparePluginVersions(left: string, right: string): number {
  const parse = (version: string) =>
    version.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(Number);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference) return difference;
  }
  return 0;
}

function getPluginCategory(plugin: InstalledPluginRecord): Exclude<PluginCategory, 'all'> {
  const permissions = plugin.manifest.permissions;
  if (permissions.some((permission) => /^(network|downloads|media)\./.test(permission)))
    return 'network';
  if (permissions.some((permission) => /^(system|tools|files)\./.test(permission))) return 'devops';
  return 'productivity';
}

function categoryLabel(category: Exclude<PluginCategory, 'all'>): string {
  return { devops: '开发运维', productivity: '效率工具', network: '网络数据' }[
    category
  ];
}

function pagesForPlugin(pluginId: string): PluginPageDescriptor[] {
  const plugin = plugins.value.find((item) => item.manifest.id === pluginId);
  if (!plugin || !plugin.enabled || plugin.status !== 'enabled') return [];
  return getPluginPageDescriptors(plugin, pages.value);
}

function availableVersion(pluginId: string): string | undefined {
  return (
    localUpdateFor(pluginId)?.availableVersion ??
    listingFor(plugins.value.find((item) => item.manifest.id === pluginId))?.recommended
  );
}

function localUpdateFor(pluginId: string): LocalPluginUpdateInfo | undefined {
  return localUpdates.value.find((item) => item.pluginId === pluginId);
}

function updateLabel(pluginId: string): string {
  const local = localUpdateFor(pluginId);
  if (local?.changed && local.availableVersion === local.currentVersion) return '目录已变化';
  const version = availableVersion(pluginId);
  return version ? '可更新 v' + version : '可更新';
}

async function openPluginDirectory() {
  if (!pluginDirectory.value) return;
  try {
    const result = await window.shellApi.openPath(pluginDirectory.value);
    if (result) throw new Error(result);
  } catch (error) {
    notifyError(error, '打开插件目录失败');
  }
}

const installPhaseLabels: Record<PluginInstallPhase, string> = {
  'resolving-marketplace': '正在解析市场条目',
  cloning: '正在下载插件仓库',
  downloading: '正在下载市场安装包',
  extracting: '正在解压插件 ZIP',
  validating: '正在校验插件清单与入口文件',
  activating: '正在激活插件版本',
  registering: '正在登记插件信息',
  completed: '插件安装完成',
  failed: '插件安装失败',
};

const nativeRuntimes = ref<NativeRuntimeHandleSummary[]>([]);
let removeNativeListener: (() => void) | undefined;

async function controlNativeWindow(plugin: InstalledPluginRecord, action: PanelAction) {
  const api = window.pluginHostApi;
  if (!api || isBusy.value) return;
  isBusy.value = true;
  try {
    await runWindowAction(api, plugin, action);
  } catch (error) {
    notifyError(error, '窗口操作失败');
  } finally {
    isBusy.value = false;
  }
}

async function refresh() {
  if (!window.pluginHostApi) {
    notifyError('插件服务不可用，请重启应用后重试', '插件服务不可用');
    return;
  }

  plugins.value = await window.pluginHostApi.listPlugins();
  localUpdates.value = await window.pluginHostApi.checkLocalPluginUpdates();
  nativeRuntimes.value = await window.pluginHostApi.listNativeRuntimes();
  const registeredPages = await window.pluginHostApi.listPages();
  pages.value = plugins.value.flatMap((plugin) =>
    getPluginPageDescriptors(plugin, registeredPages)
  );
  marketplaces.value = await window.pluginHostApi.listMarketplaces();
  await readOverviews();
  devSessions.value = await window.pluginHostApi.listDevSessions();
  const jobEntries = await Promise.all(
    plugins.value.map(
      async (plugin) =>
        [
          plugin.manifest.id,
          await window.pluginHostApi!.listPluginJobs(plugin.manifest.id),
        ] as const
    )
  );
  jobsByPlugin.value = Object.fromEntries(jobEntries);
  registerPluginRoutes(pages.value);
}

function devSessionFor(pluginId: string) {
  return devSessions.value.find((session) => session.pluginId === pluginId);
}

async function stopDevSession(pluginId: string) {
  if (!window.pluginHostApi) return;
  await runMutation(() => window.pluginHostApi!.disconnectDevSession(pluginId));
}

async function connectLocalDevSession() {
  const rootPath = localDevPath.value.trim();
  if (!rootPath || !window.pluginHostApi) return;
  await runMutation(async () => {
    await window.pluginHostApi!.connectDevSessionFromFile(rootPath);
    localDevPath.value = '';
  });
}

async function pickLocalPluginPath(target: 'install' | 'dev') {
  if (isBusy.value || !window.pluginHostApi) return;
  try {
    const selected = await window.pluginHostApi.pickLocalPluginPath();
    if (!selected) return;
    if (target === 'install') localPath.value = selected;
    else localDevPath.value = selected;
  } catch (error) {
    notifyError(error, '打开文件选择器失败');
  }
}

async function pickPluginZip() {
  if (isBusy.value || !window.pluginHostApi) return;
  try {
    const selected = await window.pluginHostApi.pickPluginZip();
    if (selected) zipPath.value = selected;
  } catch (error) {
    notifyError(error, '打开文件选择器失败');
  }
}

async function reconnectLocalDevSession(plugin: InstalledPluginRecord) {
  if (!plugin.localPath || !window.pluginHostApi) return;
  await runMutation(async () => {
    await window.pluginHostApi!.connectDevSessionFromFile(plugin.localPath!);
  });
}

async function runMutation(task: () => Promise<void>, failureTitle = '插件操作失败') {
  isBusy.value = true;
  try {
    await task();
    await refresh().catch((error) => notifyError(error, '刷新插件列表失败'));
  } catch (error) {
    if (error instanceof Error && error.message.endsWith('已取消插件安装')) {
      installProgress.value = null;
    } else notifyError(error, failureTitle);
  } finally {
    isBusy.value = false;
  }
}

async function runInstall(task: () => Promise<void>, marketPluginId?: string) {
  installProgress.value = null;
  activeMarketPluginId = marketPluginId;
  try {
    await runMutation(task, marketPluginId ? '插件安装失败' : undefined);
  } finally {
    if (marketPluginId) installProgress.value = null;
    activeMarketPluginId = undefined;
  }
}

function openPluginPage(page: PluginPageDescriptor) {
  syncRouteToPageTabs(
    {
      fullPath: page.routePath,
      meta: { pluginId: page.pluginId, pageId: page.pageId, title: page.title, icon: page.icon },
    },
    barStore
  );
  void router.push(page.routePath);
}

function openEditorPage(pageId: string) {
  const plugin = selectedPlugin.value;
  if (!plugin?.enabled || plugin.status !== 'enabled') return;
  const page = pagesForPlugin(plugin.manifest.id).find((item) => item.pageId === pageId);
  if (!page) {
    notifyError(new Error('请检查插件版本和权限后重试。'), '编辑器不可用');
    return;
  }
  closePluginDetails();
  openPluginPage(page);
}

function openInstallDrawer(method: InstallMethod = 'local') {
  installMethod.value = method;
  installDrawerVisible.value = true;
}

function openPluginDetails(plugin: InstalledPluginRecord) {
  selectedPluginId.value = plugin.manifest.id;
  detailDrawerVisible.value = true;
  detailTab.value = 'overview';
}

function closePluginDetails() {
  detailDrawerVisible.value = false;
}

function clearPluginDetails() {
  if (!detailDrawerVisible.value) selectedPluginId.value = null;
}

async function handleInstallPackage() {
  const value = packageName.value.trim();
  if (!value || !window.pluginHostApi) return;
  // Install with empty approval first so the dialog can confirm before enable.
  await runMutation(async () => {
    const record = await window.pluginHostApi!.installPluginFromPackage(value, []);
    packageName.value = '';
    pendingMarketplacePlugin.value = null;
    pendingPermissionPlugin.value = record;
    installDrawerVisible.value = false;
  });
}

async function handleRegisterLocal() {
  const value = localPath.value.trim();
  if (!value || !window.pluginHostApi) return;
  await runMutation(async () => {
    const record = await window.pluginHostApi!.registerLocalPlugin(value, []);
    localPath.value = '';
    pendingMarketplacePlugin.value = null;
    pendingPermissionPlugin.value = record;
    installDrawerVisible.value = false;
  });
}

async function handleInstallZip() {
  const value = zipPath.value.trim();
  if (!value || !window.pluginHostApi) return;
  await runInstall(async () => {
    const record = await window.pluginHostApi!.installFromZip(value);
    zipPath.value = '';
    pendingMarketplacePlugin.value = null;
    pendingPermissionPlugin.value = record;
    installDrawerVisible.value = false;
  });
}

async function handleInstallGit() {
  if (!gitUrl.value.trim() || !gitRef.value.trim() || !window.pluginHostApi) return;
  await runInstall(async () => {
    const record = await window.pluginHostApi!.installFromGit({
      url: gitUrl.value.trim(),
      ref: gitRef.value.trim(),
      refType: gitRefType.value,
      approvedPermissions: [],
    });
    gitUrl.value = '';
    gitRef.value = '';
    pendingMarketplacePlugin.value = null;
    pendingPermissionPlugin.value = record;
    installDrawerVisible.value = false;
  });
}

function requestApprovePermissions(plugin: InstalledPluginRecord) {
  pendingMarketplacePlugin.value = null;
  pendingPermissionPlugin.value = plugin;
}

function openDebugPanel(pluginId: string) {
  debugPluginId.value = pluginId;
}

function signatureBadgeClass(plugin: InstalledPluginRecord) {
  if (plugin.signatureVerified) return 'signature-badge--verified';
  if (plugin.signatureWarning) return 'signature-badge--warning';
  if (plugin.packageSha256) return 'signature-badge--unsigned';
  return 'signature-badge--na';
}

function signatureBadgeText(plugin: InstalledPluginRecord) {
  if (plugin.signatureVerified) return '已签名';
  if (plugin.signatureWarning) return '未签名';
  if (plugin.packageSha256) return '未签名';
  return '—';
}

function signatureBadgeTitle(plugin: InstalledPluginRecord) {
  if (plugin.signatureVerified) return '包签名已校验通过';
  if (plugin.signatureWarning) return plugin.signatureWarning;
  if (plugin.packageSha256) return '安装时未提供有效签名';
  return '本地/npm 安装通常无签名';
}

async function confirmApprovePermissions(
  approvedPermissions: import('@/contracts/plugin_host').PluginPermission[]
) {
  const plugin = pendingPermissionPlugin.value;
  if (!plugin || !window.pluginHostApi) return;
  pendingPermissionPlugin.value = null;
  await runMutation(async () => {
    await window.pluginHostApi!.approvePermissions(
      plugin.manifest.id,
      serializeApprovedPermissions(approvedPermissions)
    );
  });
}

function cancelPermissionDialog() {
  installSelection.value = null;
  pendingMarketplacePlugin.value = null;
  pendingPermissionPlugin.value = null;
}

async function confirmPermissionDialog(
  approvedPermissions: import('@/contracts/plugin_host').PluginPermission[]
) {
  if (pendingMarketplacePlugin.value) {
    pendingPermissionPlugin.value = null;
    await confirmMarketplaceInstall(approvedPermissions);
    return;
  }
  pendingMarketplacePlugin.value = null;
  await confirmApprovePermissions(approvedPermissions);
}

async function handleRefreshMarketplace() {
  if (!window.pluginHostApi) return;
  isMarketplaceRefreshing.value = true;
  try {
    if (marketplaceId.value.trim() && marketplaceUrl.value.trim() && marketplaceRef.value.trim()) {
      const source = {
        id: marketplaceId.value.trim(),
        url: marketplaceUrl.value.trim(),
        ref: marketplaceRef.value.trim(),
      };
      const existing = marketOverview.value;
      if (existing && existing.source === source.url && existing.ref === source.ref)
        await window.pluginHostApi.checkMarketplaceUpdates(source.id);
      else await window.pluginHostApi.refreshMarketplace(source);
    }
    await refresh();
    if (marketOverview.value?.fromCache)
      notifyError('同步失败，正在显示上次成功获取的目录。', '插件市场同步失败');
  } catch (error) {
    notifyError(error, '市场仓库拉取失败');
  } finally {
    isMarketplaceRefreshing.value = false;
  }
}

function openMarketDetails(pluginId: string, sourceId = marketplaceId.value.trim()) {
  const market = overviews.value.find((item) => item.marketplaceId === sourceId);
  if (!market?.listings.some((item) => item.pluginId === pluginId)) {
    notifyError('该插件的市场目录不可用，请先检查更新。', '插件市场不可用');
    return;
  }
  closePluginDetails();
  marketSelection.value = { marketplaceId: sourceId, pluginId };
}
function requestMarketplaceInstall(
  plugin: MarketplaceRelease,
  confirmDowngrade: boolean,
  switchFrom?: MarketplaceInstallRequest['switchFrom']
) {
  if (!selectedMarket.value) return;
  installSelection.value = {
    marketplaceId: selectedMarket.value.marketplaceId,
    pluginId: plugin.id,
    version: plugin.version,
    resolvedCommit: plugin.resolvedCommit,
    catalogSha256: selectedMarket.value.catalogSha256,
    confirmDowngrade,
    switchFrom,
  };
  pendingPermissionPlugin.value = null;
  const previous = plugins.value.find(
    (item) =>
      item.manifest.id === plugin.id &&
      item.installSource.type === 'marketplace' &&
      item.installSource.marketplaceId === selectedMarket.value?.marketplaceId &&
      item.installSource.url === plugin.repository
  );
  marketSelection.value = null;
  pendingMarketplacePlugin.value = {
    ...plugin,
    approvedPermissions: previous?.approvedPermissions,
  };
}

async function confirmMarketplaceInstall(
  approvedPermissions: import('@/contracts/plugin_host').PluginPermission[]
) {
  const plugin = pendingMarketplacePlugin.value;
  const selection = installSelection.value;
  if (!plugin || !selection || !window.pluginHostApi) return;
  pendingMarketplacePlugin.value = null;
  installSelection.value = null;
  await runInstall(async () => {
    await window.pluginHostApi!.installMarketplaceRelease({
      ...selection,
      switchFrom: selection.switchFrom ? { ...selection.switchFrom } : undefined,
      approvedPermissions: serializeApprovedPermissions(approvedPermissions),
    });
    notifySuccess(
      `${plugin.name} v${plugin.version} 已安装，可在「已安装插件」中启用。`,
      '插件安装完成'
    );
  }, plugin.id);
}

async function updatePlugin(plugin: InstalledPluginRecord) {
  if (plugin.installSource.type === 'marketplace') {
    openMarketDetails(plugin.manifest.id, plugin.installSource.marketplaceId);
    return;
  }
  if (!window.pluginHostApi) return;
  await runInstall(async () => {
    await window.pluginHostApi!.updatePlugin(plugin.manifest.id);
  });
}

async function rollbackPlugin(plugin: InstalledPluginRecord) {
  if (!window.pluginHostApi) return;
  await runMutation(async () => {
    await window.pluginHostApi!.rollbackPlugin(plugin.manifest.id);
  });
}

function uninstallPlugin(plugin: InstalledPluginRecord) {
  if (isBuiltinNativeFeature(plugin)) return;
  pendingUninstall.value = plugin;
  closePluginDetails();
}

async function confirmUninstall(retention: PluginStateRetention) {
  const plugin = pendingUninstall.value;
  if (!plugin) return;
  pendingUninstall.value = null;
  await runMutation(() =>
    window.pluginHostApi!.uninstallPluginWithState(plugin.manifest.id, retention)
  );
}

async function openNativeWindow(pluginId: string) {
  await runMutation(() => window.pluginHostApi!.openNativeWindow(pluginId));
}

async function togglePlugin(plugin: InstalledPluginRecord) {
  if (!window.pluginHostApi || (plugin.enabled && isBuiltinNativeFeature(plugin))) return;
  await runMutation(async () => {
    if (plugin.enabled) await window.pluginHostApi!.disablePlugin(plugin.manifest.id);
    else await window.pluginHostApi!.enablePlugin(plugin.manifest.id);
  });
}

watch(activeTab, (tab) => {
  if (tab !== 'marketplace' || isMarketplaceRefreshing.value) return;
  const cached = marketplaceStatus.value;
  if (cached?.fromCache) {
    marketplaceUrl.value = cached.url;
    marketplaceRef.value = cached.ref;
  }
  if (!cached || cached.fromCache) void handleRefreshMarketplace();
});

onMounted(() => {
  globalStore.setTopbarColor('');
  removeNativeListener = window.pluginHostApi?.onNativeRuntimesChanged((summaries) => {
    nativeRuntimes.value = summaries;
    if (devSessions.value.some((session) => session.nativeEntry)) {
      void window.pluginHostApi?.listDevSessions().then((sessions) => {
        devSessions.value = sessions;
      });
    }
  });
  removeInstallProgressListener = window.pluginHostApi?.onInstallProgress((progress) => {
    // The market install promise owns the result, including failures before download starts.
    if (
      activeMarketPluginId &&
      (!progress.pluginId || progress.pluginId === activeMarketPluginId) &&
      (progress.phase === 'completed' || progress.phase === 'failed')
    ) {
      installProgress.value = null;
      return;
    }
    installProgress.value = progress;
    if (progress.phase === 'failed' && progress.error) notifyError(progress.error, '插件安装失败');
  });
  void refresh();
  void window.pluginHostApi
    ?.getHostSummary()
    .then((summary) => {
      pluginDirectory.value = summary.pluginDirectory;
    })
    .catch(() => {
      pluginDirectory.value = '';
    });
});

onBeforeUnmount(() => {
  removeInstallProgressListener?.();
  removeNativeListener?.();
});
</script>

<template>
  <div class="plugins-page">
    <header class="plugins-commandbar">
      <div class="plugins-commandbar__inner">
        <UiTabs
          class="plugins-commandbar__tabs"
          :model-value="activeTab"
          :items="mainTabs"
          variant="segmented"
          size="sm"
          aria-label="插件视图"
          @update:model-value="setActiveTab"
        />
        <div v-if="!isToolTab" class="plugin-search-shell">
          <UiInput
            v-if="activeTab === 'installed'"
            v-model="installedQuery"
            class="plugin-search"
            size="sm"
            placeholder="搜索已安装插件、ID、关键词…"
            aria-label="搜索已安装插件"
          />
          <UiInput
            v-else
            v-model="marketplaceQuery"
            class="plugin-search"
            size="sm"
            placeholder="搜索插件市场名称、ID、简介…"
            aria-label="搜索插件市场"
          />
        </div>
        <div v-else class="plugin-search-spacer" aria-hidden="true" />
        <div class="plugins-commandbar__actions">
          <div class="plugins-commandbar__utilities" role="group" aria-label="开发与目录快捷入口">
            <UiTooltip content="插件运行日志" placement="bottom">
              <UiIconButton
                variant="ghost"
                size="sm"
                aria-label="插件运行日志"
                @click="router.push('/plugins/logs')"
              >
                <PluginActionIcon name="terminal" />
              </UiIconButton>
            </UiTooltip>
            <UiTooltip content="插件开发文档" placement="bottom">
              <UiIconButton
                variant="ghost"
                size="sm"
                aria-label="插件开发文档"
                @click="router.push('/plugins/docs')"
              >
                <PluginActionIcon name="docs" />
              </UiIconButton>
            </UiTooltip>
            <UiTooltip content="组件库" placement="bottom">
              <UiIconButton
                variant="ghost"
                size="sm"
                aria-label="组件库"
                @click="router.push('/components/gt-button?version=web-component')"
              >
                <PluginActionIcon name="components" />
              </UiIconButton>
            </UiTooltip>
            <UiTooltip content="打开插件目录" placement="bottom">
              <UiIconButton
                variant="ghost"
                size="sm"
                :disabled="!pluginDirectory"
                aria-label="打开插件目录"
                @click="openPluginDirectory"
              >
                <PluginActionIcon name="folder" />
              </UiIconButton>
            </UiTooltip>
          </div>
          <span class="plugins-commandbar__divider" aria-hidden="true" />
          <UiButton
            variant="secondary"
            size="sm"
            :disabled="isMarketplaceRefreshing"
            @click="handleRefreshMarketplace"
            ><template #prefix><PluginActionIcon name="refresh" /></template
            >{{ isMarketplaceRefreshing ? '检查中…' : '检查更新' }}</UiButton
          >
          <UiButton variant="primary" size="sm" @click="openInstallDrawer('local')"
            ><template #prefix><PluginActionIcon name="download" /></template>安装插件</UiButton
          >
        </div>
      </div>
    </header>

    <section
      v-if="installProgress"
      class="plugins-banner install-progress"
      :class="{ 'install-progress--failed': installProgress.phase === 'failed' }"
      aria-live="polite"
    >
      <div class="install-progress__head">
        <strong>{{ installProgressLabel }}</strong><span>{{ installProgressPercent }}%</span>
      </div>
      <div
        class="install-progress__bar"
        role="progressbar"
        :aria-valuenow="installProgressPercent"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div class="install-progress__bar-fill" :style="{ width: `${installProgressPercent}%` }" />
      </div>
    </section>

    <section v-if="activeTab === 'installed'" class="plugins-filterbar" aria-label="插件筛选">
      <div class="plugins-filterbar__inner">
        <div class="plugin-categories-shell">
          <UiScrollbar class="plugin-categories-scroll" :x="true" :y="false" aria-label="插件分类">
            <div class="plugin-categories" role="group">
              <UiButton
                v-for="category in categoryTabs"
                :key="category.key"
                class="plugin-category-btn"
                variant="ghost"
                size="sm"
                :active="categoryFilter === category.key"
                :aria-pressed="categoryFilter === category.key"
                @click="setCategory(category.key)"
                ><template #prefix
                  ><PluginActionIcon
                    :name="
                      (
                        {
                          all: 'grid',
                          devops: 'terminal',
                          productivity: 'check',
                          network: 'network',
                        } as const
                      )[category.key as PluginCategory]
                    " /></template
                >{{ category.label }}</UiButton
              >
            </div>
          </UiScrollbar>
        </div>
        <div class="plugins-filterbar__aside">
          <label class="plugin-status-filter"
            ><span>状态</span
            ><UiSelect
              :model-value="statusFilter"
              :options="statusOptions"
              size="sm"
              aria-label="筛选插件状态"
              @update:model-value="setStatus"
          /></label>
          <div class="plugin-view-switch" role="group" aria-label="插件布局">
            <UiTooltip content="卡片布局" placement="bottom">
              <UiIconButton
                class="plugin-view-switch__btn"
                variant="ghost"
                size="sm"
                :active="viewMode === 'cards'"
                :aria-pressed="viewMode === 'cards'"
                aria-label="卡片布局"
                @click="viewMode = 'cards'"
              >
                <PluginActionIcon name="grid" />
              </UiIconButton>
            </UiTooltip>
            <UiTooltip content="列表布局" placement="bottom">
              <UiIconButton
                class="plugin-view-switch__btn"
                variant="ghost"
                size="sm"
                :active="viewMode === 'list'"
                :aria-pressed="viewMode === 'list'"
                aria-label="列表布局"
                @click="viewMode = 'list'"
              >
                <PluginActionIcon name="list" />
              </UiIconButton>
            </UiTooltip>
          </div>
        </div>
      </div>
    </section>

    <main v-if="activeTab === 'installed'" class="plugin-view" role="tabpanel">
      <section class="plugin-metrics" aria-label="插件概览">
        <div
          role="button"
          tabindex="0"
          class="plugin-metric plugin-metric--interactive"
          :class="{ 'plugin-metric--active': statusFilter === 'enabled' }"
          :aria-pressed="statusFilter === 'enabled'"
          @click="toggleMetricStatusFilter('enabled')"
          @keydown.enter.prevent="toggleMetricStatusFilter('enabled')"
          @keydown.space.prevent="toggleMetricStatusFilter('enabled')"
        >
          <div class="plugin-metric__copy">
            <span>已启用插件</span>
            <strong
              >{{ enabledCount }} <small>/ {{ plugins.length }}</small></strong
            >
          </div>
          <span class="plugin-metric__icon plugin-metric__icon--success" aria-hidden="true"
            ><PluginActionIcon name="check"
          /></span>
        </div>
        <div class="plugin-metric">
          <div class="plugin-metric__copy">
            <span>常驻内存消耗</span>
            <strong class="plugin-metric__placeholder">—</strong>
          </div>
          <span class="plugin-metric__icon plugin-metric__icon--neutral" aria-hidden="true"
            ><PluginActionIcon name="memory"
          /></span>
        </div>
        <div
          role="button"
          tabindex="0"
          class="plugin-metric plugin-metric--interactive"
          :class="{
            'plugin-metric--active': statusFilter === 'updatable',
            'plugin-metric--highlight': availableUpdates.length > 0,
          }"
          :aria-pressed="statusFilter === 'updatable'"
          @click="toggleMetricStatusFilter('updatable')"
          @keydown.enter.prevent="toggleMetricStatusFilter('updatable')"
          @keydown.space.prevent="toggleMetricStatusFilter('updatable')"
        >
          <div class="plugin-metric__copy">
            <span>可用更新</span>
            <strong>{{ availableUpdates.length }} <small>项升级</small></strong>
          </div>
          <span class="plugin-metric__icon plugin-metric__icon--warning" aria-hidden="true"
            ><PluginActionIcon name="refresh"
          /></span>
        </div>
        <div class="plugin-metric">
          <div class="plugin-metric__copy">
            <span>沙盒安全指标</span>
            <strong class="plugin-metric__placeholder">—</strong>
          </div>
          <span class="plugin-metric__icon plugin-metric__icon--neutral" aria-hidden="true"
            ><PluginActionIcon name="shield"
          /></span>
        </div>
      </section>

      <UiScrollbar
        class="plugin-list-scroll"
        :x="viewMode === 'list'"
        :y="true"
        :size="6"
        aria-label="已安装插件列表"
      >
        <section v-if="plugins.length === 0" class="empty-state">
          <span class="empty-state__icon" aria-hidden="true">
            <PluginActionIcon name="plug" />
          </span>
          <strong>本地还没有已安装插件</strong>
          <span>可以从本地目录、NPM、Git 或插件市场安装扩展能力。</span>
          <UiButton variant="primary" size="sm" @click="openInstallDrawer('local')"
            ><template #prefix><PluginActionIcon name="download" /></template>安装插件</UiButton
          >
        </section>
        <section v-else-if="filteredPlugins.length === 0" class="empty-state">
          <span class="empty-state__icon" aria-hidden="true">
            <PluginActionIcon name="search" />
          </span>
          <strong>没有匹配的插件</strong>
          <span>试试调整搜索关键词、分类或状态筛选条件。</span>
        </section>
        <section
          v-else-if="viewMode === 'cards'"
          class="installed-cards"
          aria-label="已安装插件卡片"
        >
          <article
            v-for="plugin in paginatedPlugins"
            :key="plugin.manifest.id"
            class="installed-card"
            :class="{
              'installed-card--disabled': !plugin.enabled,
              'installed-card--errored': plugin.status === 'errored',
            }"
          >
            <div class="installed-card__top">
              <div
                class="plugin-avatar"
                :data-tone="pluginAvatarTone(plugin.manifest.id)"
                aria-hidden="true"
              >
                {{ plugin.manifest.displayName.slice(0, 1) }}
              </div>
              <div class="installed-card__identity">
                <div class="installed-card__title-row">
                  <h2 :title="plugin.manifest.displayName">{{ plugin.manifest.displayName }}</h2>
                  <span class="plugin-version-pill">v{{ plugin.manifest.version }}</span>
                  <span
                    v-if="plugin.manifest.contributes?.desktopWidgets?.length"
                    class="plugin-version-pill"
                    >桌面组件</span
                  >
                </div>
                <div class="installed-card__meta-row">
                  <small :title="plugin.manifest.id">{{ plugin.manifest.id }}</small>
                  <UiTagChip
                    :label="installSourceLabel(plugin)"
                    :color="installSourceColor(plugin.installSource.type)"
                    subtle
                  />
                </div>
              </div>
              <UiSwitch
                v-if="!isBuiltinNativeFeature(plugin) || !plugin.enabled"
                :model-value="plugin.enabled"
                :disabled="isBusy"
                :aria-label="`${plugin.manifest.displayName}${plugin.enabled ? '停用' : '启用'}`"
                @update:model-value="togglePlugin(plugin)"
              />
            </div>
            <p class="installed-card__description">
              {{ plugin.manifest.description || '暂无插件说明' }}
            </p>
            <div
              v-if="
                pagesForPlugin(plugin.manifest.id).length ||
                nativeWindowActions(plugin, nativeRuntimes).length
              "
              class="plugin-page-links"
              aria-label="插件页面"
            >
              <UiButton
                v-for="item in nativeWindowActions(plugin, nativeRuntimes)"
                :key="item.action"
                class="plugin-page-link"
                variant="secondary"
                size="sm"
                :disabled="isBusy"
                @click="controlNativeWindow(plugin, item.action)"
                >{{ item.label }}</UiButton
              >
              <UiButton
                v-for="page in pagesForPlugin(plugin.manifest.id)"
                :key="page.pageId"
                class="plugin-page-link"
                variant="secondary"
                size="sm"
                @click="openPluginPage(page)"
                ><template #prefix><PluginActionIcon name="external" /></template>
                {{ page.title }}
              </UiButton>
            </div>
            <div class="installed-card__footer">
              <div class="installed-card__signals">
                <span
                  v-if="availableUpdateIds.has(plugin.manifest.id)"
                  class="plugin-update-badge"
                  >{{ updateLabel(plugin.manifest.id) }}</span
                >
                <span v-else class="plugin-state-badge" :class="pluginStatusClass(plugin.status)">{{
                  pluginStatusLabel(plugin.status)
                }}</span>
                <span
                  v-if="signatureBadgeText(plugin) !== '—'"
                  class="signature-badge"
                  :class="signatureBadgeClass(plugin)"
                  :title="signatureBadgeTitle(plugin)"
                  >{{ signatureBadgeText(plugin) }}</span
                >
                <span v-if="devSessionFor(plugin.manifest.id)" class="plugin-dev-badge"
                  >开发 ·
                  {{
                    devSessionFor(plugin.manifest.id)?.nativeEntry
                      ? 'Rust'
                      : devSessionFor(plugin.manifest.id)?.port
                  }}</span
                >
              </div>
              <UiButton
                v-if="availableUpdateIds.has(plugin.manifest.id)"
                class="installed-card__detail-btn"
                variant="primary"
                size="sm"
                :disabled="isBusy"
                @click="updatePlugin(plugin)"
                ><template #prefix><PluginActionIcon name="refresh" /></template>更新</UiButton
              >
              <UiButton
                class="installed-card__detail-btn"
                variant="ghost"
                size="sm"
                :disabled="isBusy"
                @click="openPluginDetails(plugin)"
                ><template #prefix><PluginActionIcon name="info" /></template>详情</UiButton
              >
            </div>
          </article>
        </section>
        <div v-else class="installed-table-wrap" aria-label="已安装插件列表">
          <table class="installed-table">
            <thead>
              <tr>
                <th>状态</th>
                <th>插件标识 / 名称</th>
                <th>版本</th>
                <th>分类</th>
                <th>来源</th>
                <th>签名</th>
                <th>内存</th>
                <th class="installed-table__actions-col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="plugin in paginatedPlugins"
                :key="plugin.manifest.id"
                :class="{ 'installed-table__row--disabled': !plugin.enabled }"
              >
                <td>
                  <UiSwitch
                    v-if="!isBuiltinNativeFeature(plugin) || !plugin.enabled"
                    :model-value="plugin.enabled"
                    :disabled="isBusy"
                    :aria-label="`${plugin.manifest.displayName}${plugin.enabled ? '停用' : '启用'}`"
                    @update:model-value="togglePlugin(plugin)"
                  />
                </td>
                <td>
                  <div class="installed-table__plugin">
                    <div
                      class="plugin-avatar plugin-avatar--sm"
                      :data-tone="pluginAvatarTone(plugin.manifest.id)"
                      aria-hidden="true"
                    >
                      {{ plugin.manifest.displayName.slice(0, 1) }}
                    </div>
                    <div class="installed-table__plugin-copy">
                      <strong>{{ plugin.manifest.displayName }}</strong>
                      <small>{{ plugin.manifest.id }}</small>
                      <div
                        v-if="
                          pagesForPlugin(plugin.manifest.id).length ||
                          nativeWindowActions(plugin, nativeRuntimes).length
                        "
                        class="plugin-page-links"
                      >
                        <UiButton
                          v-for="item in nativeWindowActions(plugin, nativeRuntimes)"
                          :key="item.action"
                          class="plugin-page-link"
                          variant="secondary"
                          size="sm"
                          :disabled="isBusy"
                          @click="controlNativeWindow(plugin, item.action)"
                          >{{ item.label }}</UiButton
                        >
                        <UiButton
                          v-for="page in pagesForPlugin(plugin.manifest.id)"
                          :key="page.pageId"
                          class="plugin-page-link"
                          variant="secondary"
                          size="sm"
                          @click="openPluginPage(page)"
                          ><template #prefix><PluginActionIcon name="external" /></template>
                          {{ page.title }}
                        </UiButton>
                      </div>
                    </div>
                  </div>
                </td>
                <td>
                  <div class="installed-table__version">
                    <span class="plugin-version-pill">v{{ plugin.manifest.version }}</span>
                    <span
                      v-if="plugin.manifest.contributes?.desktopWidgets?.length"
                      class="plugin-version-pill"
                      >桌面组件</span
                    >
                    <span
                      v-if="availableUpdateIds.has(plugin.manifest.id)"
                      class="plugin-update-badge"
                      >↑ {{ updateLabel(plugin.manifest.id) }}</span
                    >
                  </div>
                </td>
                <td>
                  <span class="plugin-category-label">{{
                    categoryLabel(getPluginCategory(plugin))
                  }}</span>
                </td>
                <td>
                  <UiTagChip
                    :label="installSourceLabel(plugin)"
                    :color="installSourceColor(plugin.installSource.type)"
                    subtle
                  />
                </td>
                <td>
                  <span
                    class="signature-badge"
                    :class="signatureBadgeClass(plugin)"
                    :title="signatureBadgeTitle(plugin)"
                    >{{ signatureBadgeText(plugin) }}</span
                  >
                </td>
                <td class="installed-table__muted">—</td>
                <td class="installed-table__actions-col">
                  <UiButton
                    variant="ghost"
                    size="sm"
                    :disabled="isBusy"
                    @click="openPluginDetails(plugin)"
                    ><template #prefix><PluginActionIcon name="info" /></template>详情</UiButton
                  >
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UiScrollbar>
      <PluginPagination
        v-if="filteredPlugins.length > installedPageSize"
        v-model:page="installedPage"
        v-model:page-size="installedPageSize"
        :total="filteredPlugins.length"
      />
    </main>

    <main
      v-else-if="activeTab === 'marketplace'"
      class="plugin-view plugin-view--market"
      role="tabpanel"
    >
      <div class="marketplace-toolbar">
        <div class="marketplace-heading">
          <div class="marketplace-heading__identity">
            <span class="marketplace-heading__mark" aria-hidden="true">
              <PluginActionIcon name="store" />
            </span>
            <h2>插件市场</h2>
            <span class="marketplace-source-pill">
              {{ marketplaceStatus?.catalog.name || marketplaceId }}
              <template v-if="marketOverview">
                · {{ marketOverview.fromCache ? '离线缓存' : '已同步' }} ·
                {{ new Date(marketOverview.refreshedAt).toLocaleString() }}
              </template>
              <template v-else> · 尚未同步</template>
            </span>
          </div>
          <div class="marketplace-sorting" role="group" aria-label="市场排序">
            <span>排序</span>
            <UiButton
              class="marketplace-sort-btn"
              variant="ghost"
              size="sm"
              :active="marketplaceSort === 'catalog'"
              @click="marketplaceSort = 'catalog'"
              ><template #prefix><PluginActionIcon name="order" /></template>目录顺序</UiButton
            >
            <UiButton
              class="marketplace-sort-btn"
              variant="ghost"
              size="sm"
              :active="marketplaceSort === 'version'"
              @click="marketplaceSort = 'version'"
              ><template #prefix><PluginActionIcon name="refresh" /></template>最新版本</UiButton
            >
            <UiButton
              class="marketplace-sort-btn"
              variant="ghost"
              size="sm"
              :active="marketplaceSort === 'name'"
              @click="marketplaceSort = 'name'"
              ><template #prefix><PluginActionIcon name="order" /></template>名称</UiButton
            >
          </div>
        </div>
        <UiDisclosure title="市场来源设置" class="marketplace-settings">
          <div class="marketplace-settings__body">
            <UiInput v-model="marketplaceId" size="sm" placeholder="市场 ID" />
            <UiInput v-model="marketplaceRef" size="sm" placeholder="分支或标签" />
            <UiInput v-model="marketplaceUrl" size="sm" placeholder="catalog.json HTTPS URL" />
          </div>
        </UiDisclosure>
      </div>
      <div
        v-if="isMarketplaceRefreshing && sortedMarketplacePlugins.length === 0"
        class="marketplace-loading"
        aria-live="polite"
      >
        正在同步市场目录…
      </div>
      <div v-else-if="sortedMarketplacePlugins.length === 0" class="empty-state">
        <span class="empty-state__icon" aria-hidden="true">
          <PluginActionIcon name="store" />
        </span>
        <strong>暂无市场插件</strong>
        <span>检查市场来源设置或调整搜索条件。</span>
      </div>
      <template v-else>
        <UiScrollbar
          class="plugin-list-scroll"
          :x="false"
          :y="true"
          :size="6"
          aria-label="市场插件列表"
        >
          <div class="marketplace-content">
            <article
              v-if="marketplacePage === 1 && sortedMarketplacePlugins[0]"
              class="marketplace-feature"
            >
              <div class="marketplace-feature__content">
                <div class="marketplace-feature__badges">
                  <span class="marketplace-feature__eyebrow">{{
                    marketplaceQuery.trim() ? '搜索结果' : '市场插件'
                  }}</span>
                  <span class="version-badge">v{{ sortedMarketplacePlugins[0].version }}</span>
                </div>
                <h3>{{ sortedMarketplacePlugins[0].name }}</h3>
                <p>
                  {{ sortedMarketplacePlugins[0].description || sortedMarketplacePlugins[0].id }}
                </p>
                <div class="marketplace-feature__meta">
                  <code>{{ sortedMarketplacePlugins[0].id }}</code>
                  <span
                    >运行时权限：{{
                      sortedMarketplacePlugins[0].permissions?.length || 0
                    }}
                    项需确认</span
                  >
                </div>
              </div>
              <div class="marketplace-feature__action">
                <UiButton
                  variant="primary"
                  size="sm"
                  :disabled="isBusy"
                  @click="openMarketDetails(sortedMarketplacePlugins[0].id)"
                  >{{ marketAction(sortedMarketplacePlugins[0]) }}</UiButton
                >
                <small
                  >{{ sortedMarketplacePlugins[0].refType }} ·
                  {{ sortedMarketplacePlugins[0].ref }}</small
                >
              </div>
            </article>
            <section
              v-if="paginatedMarketplacePlugins.length"
              class="marketplace-grid"
              aria-label="市场插件列表"
            >
              <article
                v-for="plugin in paginatedMarketplacePlugins"
                :key="plugin.id"
                class="marketplace-card"
              >
                <div class="marketplace-card__top">
                  <div
                    class="plugin-avatar"
                    :data-tone="pluginAvatarTone(plugin.id)"
                    aria-hidden="true"
                  >
                    {{ plugin.name.slice(0, 1) }}
                  </div>
                  <div class="marketplace-card__identity">
                    <h3 :title="plugin.name">{{ plugin.name }}</h3>
                    <small :title="plugin.id">{{ plugin.id }}</small>
                  </div>
                  <span class="version-badge">v{{ plugin.version }}</span>
                </div>
                <p>{{ plugin.description || plugin.id }}</p>
                <div class="marketplace-card__footer">
                  <span>{{ plugin.permissions?.length || 0 }} 项权限</span>
                  <UiButton
                    variant="secondary"
                    size="sm"
                    :disabled="isBusy"
                    @click="openMarketDetails(plugin.id)"
                    >{{ marketAction(plugin) }}</UiButton
                  >
                </div>
              </article>
            </section>
          </div>
        </UiScrollbar>
        <PluginPagination
          v-if="sortedMarketplacePlugins.length > marketplacePageSize"
          v-model:page="marketplacePage"
          v-model:page-size="marketplacePageSize"
          :total="sortedMarketplacePlugins.length"
        />
      </template>
    </main>

    <PluginWorkflowEditor v-else-if="activeTab === 'workflows'" />
    <PluginPlayground v-else-if="activeTab === 'playground'" />

    <UiDrawer
      :model-value="!!selectedListing"
      width="min(540px, 100vw)"
      :style="drawerOffsetStyle"
      z-index="var(--ui-z-secure-modal)"
      aria-label="市场插件详情"
      @update:model-value="!$event && (marketSelection = null)"
    >
      <template #header>
        <div class="drawer-header-row">
          <div class="drawer-heading">
            <h2>{{ selectedListing?.releases[0].name }}</h2>
            <p v-if="selectedListing">{{ selectedListing.pluginId }}</p>
          </div>
          <UiIconButton
            variant="ghost"
            size="sm"
            aria-label="关闭市场插件详情"
            @click="marketSelection = null"
          >
            <PluginActionIcon name="close" />
          </UiIconButton>
        </div>
      </template>
      <!-- Keep the slotted container stable while the drawer moves it to the overlay. -->
      <div class="drawer-body">
        <PluginMarketplaceDetails
          v-if="selectedMarket && selectedListing"
          :key="selectedMarket.catalogSha256 + selectedListing.pluginId"
          :market="selectedMarket"
          :listing="selectedListing"
          :installed="plugins.find((item) => item.manifest.id === selectedListing?.pluginId)"
          @install="requestMarketplaceInstall"
          @changed="readOverviews"
        />
      </div>
    </UiDrawer>

    <UiDrawer
      :model-value="installDrawerVisible"
      width="min(480px, 100vw)"
      :style="drawerOffsetStyle"
      z-index="var(--ui-z-secure-modal)"
      aria-label="添加插件"
      @update:model-value="installDrawerVisible = $event"
    >
      <template #header>
        <div class="drawer-header-row">
          <div class="drawer-heading">
            <h2>添加插件</h2>
            <p>支持本地目录、ZIP 包、NPM 包和 Git 仓库</p>
          </div>
          <UiIconButton
            variant="ghost"
            size="sm"
            aria-label="关闭添加插件"
            @click="installDrawerVisible = false"
          >
            <PluginActionIcon name="close" />
          </UiIconButton>
        </div>
      </template>
      <div class="drawer-body">
        <UiTabs
          :model-value="installMethod"
          :items="installMethodTabs"
          variant="segmented"
          size="sm"
          stretch
          aria-label="安装方式"
          @update:model-value="setInstallMethod"
        />
        <div v-if="installMethod === 'local'" class="drawer-form">
          <label class="field"
            ><span>插件目录或清单</span>
            <div class="field-row">
              <UiInput v-model="localPath" placeholder="选择插件目录或 plugin.json" />
              <UiButton
                variant="secondary"
                :disabled="isBusy"
                @click="pickLocalPluginPath('install')"
                ><template #prefix><PluginActionIcon name="folder" /></template>选择</UiButton
              >
            </div></label
          >
          <UiButton
            variant="primary"
            block
            :disabled="isBusy || !localPath.trim()"
            @click="handleRegisterLocal"
            ><template #prefix><PluginActionIcon name="plug" /></template>注册插件</UiButton
          >
          <div class="drawer-subsection">
            <div class="drawer-subsection__title">本地开发会话</div>
            <label class="field"
              ><span>开发目录</span>
              <div class="field-row">
                <UiInput v-model="localDevPath" placeholder="含 plugin.dev.json 的目录" />
                <UiButton variant="secondary" :disabled="isBusy" @click="pickLocalPluginPath('dev')"
                  ><template #prefix><PluginActionIcon name="folder" /></template>选择</UiButton
                >
              </div></label
            >
            <UiButton
              variant="secondary"
              block
              :disabled="isBusy || !localDevPath.trim()"
              @click="connectLocalDevSession"
              ><template #prefix><PluginActionIcon name="plug" /></template>连接开发会话</UiButton
            >
          </div>
        </div>
        <div v-else-if="installMethod === 'zip'" class="drawer-form">
          <label class="field">
            <span>ZIP 插件包</span>
            <div class="field-row">
              <UiInput v-model="zipPath" placeholder="选择 .zip 文件" />
              <UiButton variant="secondary" :disabled="isBusy" @click="pickPluginZip">
                <template #prefix><PluginActionIcon name="folder" /></template>选择
              </UiButton>
            </div>
          </label>
          <UiButton
            variant="primary"
            block
            :disabled="isBusy || !zipPath.trim()"
            @click="handleInstallZip"
          >
            <template #prefix><PluginActionIcon name="download" /></template>安装插件
          </UiButton>
        </div>
        <div v-else-if="installMethod === 'npm'" class="drawer-form">
          <label class="field"
            ><span>NPM 包名</span>
            <UiInput v-model="packageName" placeholder="例如：guyantools-plugin-demo"
          /></label>
          <UiButton
            variant="primary"
            block
            :disabled="isBusy || !packageName.trim()"
            @click="handleInstallPackage"
            ><template #prefix><PluginActionIcon name="download" /></template>安装插件</UiButton
          >
        </div>
        <div v-else class="drawer-form">
          <label class="field"
            ><span>Git 仓库</span>
            <UiInput v-model="gitUrl" placeholder="https://github.com/owner/plugin"
          /></label>
          <div class="field-row field-row--git">
            <UiInput v-model="gitRef" placeholder="v1.0.0" />
            <UiSelect
              :model-value="gitRefType"
              :options="gitRefOptions"
              size="sm"
              aria-label="Git 引用类型"
              @update:model-value="setGitRefType"
            />
          </div>
          <UiButton
            variant="primary"
            block
            :disabled="isBusy || !gitUrl.trim() || !gitRef.trim()"
            @click="handleInstallGit"
            ><template #prefix><PluginActionIcon name="download" /></template>安装插件</UiButton
          >
        </div>
      </div>
    </UiDrawer>

    <UiDrawer
      :model-value="detailDrawerVisible"
      width="min(500px, 100vw)"
      :style="drawerOffsetStyle"
      z-index="var(--ui-z-secure-modal)"
      aria-label="插件详情"
      @update:model-value="detailDrawerVisible = $event"
      @after-close="clearPluginDetails"
    >
      <template v-if="selectedPlugin" #header>
        <div class="plugin-inspector">
          <div class="plugin-inspector__identity">
            <div
              class="plugin-avatar"
              :data-tone="pluginAvatarTone(selectedPlugin.manifest.id)"
              aria-hidden="true"
            >
              {{ selectedPlugin.manifest.displayName.slice(0, 1) }}
            </div>
            <div class="plugin-inspector__title">
              <div class="plugin-inspector__title-row">
                <h2>{{ selectedPlugin.manifest.displayName }}</h2>
                <span
                  v-if="selectedPlugin.manifest.contributes?.desktopWidgets?.length"
                  class="plugin-version-pill"
                  >桌面组件</span
                >
                <span class="plugin-version-pill">v{{ selectedPlugin.manifest.version }}</span>
              </div>
              <div class="plugin-inspector__meta">
                <code>{{ selectedPlugin.manifest.id }}</code>
                <UiTagChip
                  :label="installSourceLabel(selectedPlugin)"
                  :color="installSourceColor(selectedPlugin.installSource.type)"
                  subtle
                />
                <UiTagChip
                  v-if="selectedPlugin.installSource.workerConsent"
                  :label="
                    selectedPlugin.installSource.workerConsent.mode === 'full'
                      ? '完整运行（高风险）'
                      : '受限运行'
                  "
                  :color="
                    selectedPlugin.installSource.workerConsent.mode === 'full'
                      ? 'var(--gt-color-danger)'
                      : 'var(--gt-color-primary)'
                  "
                  subtle
                />
              </div>
            </div>
            <div class="plugin-inspector__head-right">
              <span class="plugin-state-badge" :class="pluginStatusClass(selectedPlugin.status)">{{
                pluginStatusLabel(selectedPlugin.status)
              }}</span>
              <UiIconButton
                variant="ghost"
                size="sm"
                aria-label="关闭插件详情"
                @click="closePluginDetails"
              >
                <PluginActionIcon name="close" />
              </UiIconButton>
            </div>
          </div>
          <div class="plugin-inspector__actions">
            <UiButton
              v-if="
                (selectedPlugin.installSource.type === 'local' &&
                  localUpdateFor(selectedPlugin.manifest.id)?.changed) ||
                selectedPlugin.installSource.type === 'git' ||
                selectedPlugin.installSource.type === 'marketplace'
              "
              variant="primary"
              size="sm"
              :disabled="isBusy"
              @click="updatePlugin(selectedPlugin)"
              ><template #prefix><PluginActionIcon name="refresh" /></template>更新插件</UiButton
            >
            <UiButton
              variant="secondary"
              size="sm"
              :disabled="isBusy"
              @click="openDebugPanel(selectedPlugin.manifest.id)"
              ><template #prefix><PluginActionIcon name="settings" /></template>调试</UiButton
            >
            <UiButton
              v-if="!isBuiltinNativeFeature(selectedPlugin)"
              variant="danger"
              size="sm"
              :disabled="isBusy"
              @click="uninstallPlugin(selectedPlugin)"
              ><template #prefix><PluginActionIcon name="trash" /></template>卸载</UiButton
            >
          </div>
          <UiTabs
            :model-value="detailTab"
            :items="detailTabs"
            variant="segmented"
            size="sm"
            stretch
            aria-label="插件详情内容"
            @update:model-value="setDetailTab"
          />
        </div>
      </template>
      <div v-if="selectedPlugin" class="drawer-body plugin-details">
        <template v-if="detailTab === 'overview'">
          <div
            v-if="selectedPlugin.manifest.contributes?.desktopWidgets?.length"
            class="detail-status-card"
          >
            <div class="detail-status-card__copy">
              <strong>桌面组件</strong>
              <span>{{ selectedDesktopTitles }}</span>
              <span v-if="!selectedPlugin.enabled">启用插件并授权后，可在桌面组件中添加。</span>
            </div>
            <UiButton
              v-if="selectedPlugin.enabled"
              size="sm"
              @click="router.push({ path: '/desktop-widgets', query: { section: 'plugins' } })"
              >管理组件</UiButton
            >
          </div>
          <div
            v-if="isBuiltinNativeFeature(selectedPlugin) && selectedPlugin.enabled"
            class="detail-status-card"
          >
            <div v-if="isBuiltinDesktop(selectedPlugin)" class="detail-status-card__copy">
              <strong>内置桌面组件</strong>
              <span>停止仅对本次运行生效。可在「基础设置」中调整随应用启动。</span>
            </div>
            <div v-else class="detail-status-card__copy">
              <strong>内置截图</strong>
              <span>截图和录屏随应用更新。框选区域后，点击工具栏中的录屏按钮即可录制。</span>
            </div>
          </div>
          <div v-else class="detail-status-card">
            <div class="detail-status-card__copy">
              <strong>插件启用状态</strong>
              <span>控制插件是否加载运行并注册功能入口</span>
            </div>
            <UiSwitch
              :model-value="selectedPlugin.enabled"
              :disabled="isBusy"
              aria-label="启用插件"
              @update:model-value="togglePlugin(selectedPlugin!)"
            />
          </div>
          <UiButton
            v-if="!isBuiltinNativeFeature(selectedPlugin) && supportsStandaloneWindow(selectedPlugin)"
            size="sm"
            variant="primary"
            :disabled="isBusy || !selectedPlugin.enabled || selectedPlugin.status !== 'enabled'"
            @click="openNativeWindow(selectedPlugin.manifest.id)"
            >打开窗口</UiButton
          >
          <p class="detail-description">
            {{ selectedPlugin.manifest.description || '暂无描述' }}
          </p>
          <dl class="detail-facts">
            <div>
              <dt>安装来源</dt>
              <dd>{{ installSourceLabel(selectedPlugin) }}</dd>
            </div>
            <div>
              <dt>来源标识</dt>
              <dd>
                {{
                  selectedPlugin.installSource.value ||
                  selectedPlugin.installSource.url ||
                  selectedPlugin.installSource.marketplaceId ||
                  '内置'
                }}
              </dd>
            </div>
            <div>
              <dt>运行状态</dt>
              <dd>{{ pluginStatusLabel(selectedPlugin.status) }}</dd>
            </div>
            <div>
              <dt>已授权限</dt>
              <dd>
                {{ selectedPlugin.approvedPermissions.length }} /
                {{ selectedPlugin.manifest.permissions.length }}
              </dd>
            </div>
            <div>
              <dt>能力声明</dt>
              <dd>{{ selectedPlugin.manifest.capabilities.length }} 项</dd>
            </div>
            <div v-if="selectedPlugin.installSource.resolvedCommit">
              <dt>解析提交</dt>
              <dd class="detail-facts__mono">{{ selectedPlugin.installSource.resolvedCommit }}</dd>
            </div>
          </dl>
          <div
            v-if="
              pagesForPlugin(selectedPlugin.manifest.id).length ||
              nativeWindowActions(selectedPlugin, nativeRuntimes).length
            "
            class="detail-section"
          >
            <h3>{{ selectedPlugin.manifest.nativeUi ? '应用窗口' : '插件页面' }}</h3>
            <div class="plugin-page-links">
              <UiButton
                v-for="item in nativeWindowActions(selectedPlugin, nativeRuntimes)"
                :key="item.action"
                class="plugin-page-link"
                variant="secondary"
                size="sm"
                :disabled="isBusy"
                @click="controlNativeWindow(selectedPlugin, item.action)"
                >{{ item.label }}</UiButton
              >
              <UiButton
                v-for="page in pagesForPlugin(selectedPlugin.manifest.id)"
                :key="page.pageId"
                class="plugin-page-link"
                variant="secondary"
                size="sm"
                @click="openPluginPage(page)"
                ><template #prefix><PluginActionIcon name="external" /></template>
                {{ page.title }}
              </UiButton>
            </div>
          </div>
          <div
            v-if="
              devSessionFor(selectedPlugin.manifest.id) ||
              selectedPlugin.installSource.type === 'local'
            "
            class="detail-section detail-card"
          >
            <div class="detail-section__head">
              <h3>开发会话</h3>
              <span v-if="devSessionFor(selectedPlugin.manifest.id)" class="plugin-dev-badge">{{
                devSessionFor(selectedPlugin.manifest.id)?.nativeEntry
                  ? 'Rust · 本地编译'
                  : '127.0.0.1:' + devSessionFor(selectedPlugin.manifest.id)?.port
              }}</span>
            </div>
            <p v-if="devSessionFor(selectedPlugin.manifest.id)" class="detail-note">
              已连接本地热重载开发服务
            </p>
            <p v-else class="detail-note">当前未连接开发会话</p>
            <div>
              <UiButton
                v-if="devSessionFor(selectedPlugin.manifest.id)"
                variant="secondary"
                size="sm"
                :disabled="isBusy"
                @click="stopDevSession(selectedPlugin.manifest.id)"
                ><template #prefix><PluginActionIcon name="unplug" /></template
                >断开开发会话</UiButton
              >
              <UiButton
                v-else
                variant="secondary"
                size="sm"
                :disabled="isBusy || !selectedPlugin.localPath"
                @click="reconnectLocalDevSession(selectedPlugin)"
                ><template #prefix><PluginActionIcon name="plug" /></template>重连开发会话</UiButton
              >
            </div>
          </div>
          <div v-if="jobsByPlugin[selectedPlugin.manifest.id]?.length" class="detail-section">
            <h3>任务</h3>
            <PluginJobPanel :jobs="jobsByPlugin[selectedPlugin.manifest.id] || []" />
          </div>
          <div
            v-if="
              selectedPlugin.installSource.type === 'git' ||
              selectedPlugin.installSource.type === 'marketplace'
            "
            class="detail-actions"
          >
            <UiButton
              variant="ghost"
              size="sm"
              :disabled="isBusy"
              @click="rollbackPlugin(selectedPlugin)"
              ><template #prefix><PluginActionIcon name="undo" /></template>回滚上一版本</UiButton
            >
          </div>
        </template>
        <div v-else-if="detailTab === 'permissions'" class="detail-section">
          <p class="detail-note">
            此插件已声明 {{ selectedPlugin.manifest.permissions.length }} 项权限，其中
            {{ selectedPlugin.approvedPermissions.length }} 项已批准。
          </p>
          <div v-if="selectedPlugin.manifest.permissions.length" class="permission-list">
            <span
              v-for="permission in selectedPlugin.manifest.permissions"
              :key="permission"
              :class="{
                'permission-list__pending':
                  !selectedPlugin.approvedPermissions.includes(permission),
              }"
              >{{ permission }}</span
            >
          </div>
          <p v-else class="detail-note">此插件未声明任何宿主权限。</p>
          <div v-if="selectedPlugin.manifest.permissions.length">
            <UiButton
              variant="primary"
              size="sm"
              :disabled="isBusy"
              @click="requestApprovePermissions(selectedPlugin)"
              ><template #prefix><PluginActionIcon name="check" /></template>管理权限</UiButton
            >
          </div>
        </div>
        <div v-else-if="detailTab === 'changelog'" class="detail-section">
          <div class="detail-section__head">
            <h3>更新日志</h3>
            <UiButton
              v-if="installedListing"
              variant="secondary"
              size="sm"
              @click="
                openMarketDetails(
                  selectedPlugin.manifest.id,
                  selectedPlugin.installSource.marketplaceId
                )
              "
              >版本、更新策略与反馈</UiButton
            >
          </div>
          <template v-if="installedListing">
            <article
              v-for="release in installedListing.releases"
              :key="release.version"
              class="changelog-card"
            >
              <strong>v{{ release.version }}</strong>
              <p class="detail-note changelog-card__body">
                {{ release.changelog || '此版本未提供更新日志。' }}
              </p>
            </article>
          </template>
          <p v-else class="detail-note">当前插件没有可用的市场更新日志。</p>
        </div>
        <PluginSettingsPanel
          v-else
          :key="selectedPlugin.manifest.id"
          :plugin-id="selectedPlugin.manifest.id"
          :schema="selectedPlugin.manifest.settings"
          :enabled="selectedPlugin.enabled && selectedPlugin.status === 'enabled'"
          :splash-animations="selectedPlugin.manifest.contributes?.splashAnimations"
          @open-editor="openEditorPage"
          :extensions="selectedPlugin.manifest.contributes?.extensions"
          :approved-permissions="selectedPlugin.approvedPermissions"
          :standalone-window="supportsStandaloneWindow(selectedPlugin)"
          :startup-page="getPluginStartupPage(selectedPlugin)?.title"
          :runtime-startup="supportsRuntimeStartup(selectedPlugin)"
          :page-open-modes="selectedPluginPageOpenModes"
        />
      </div>
    </UiDrawer>

    <PluginPermissionDialog
      :plugin="permissionDialogPlugin"
      :visible="Boolean(permissionDialogPlugin)"
      :mode="permissionDialogMode"
      :remote="permissionDialogRemote"
      @cancel="cancelPermissionDialog"
      @confirm="confirmPermissionDialog"
    />
    <PluginUninstallDialog
      v-if="pendingUninstall"
      :name="pendingUninstall.manifest.displayName"
      @cancel="pendingUninstall = null"
      @confirm="confirmUninstall"
    />
    <PluginDebugPanel
      :plugin-id="debugPluginId || ''"
      :visible="Boolean(debugPluginId)"
      @close="debugPluginId = null"
    />
  </div>
</template>

<style scoped lang="scss" src="./Plugins.stitch.scss"></style>
