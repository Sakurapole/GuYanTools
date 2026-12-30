<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import MainPageLayout from '@/windows/main/components/layout/MainPageLayout.vue';
import UiButton from '@/windows/main/components/ui/UiButton.vue';
import UiDialog from '@/windows/main/components/ui/UiDialog.vue';
import UiIconButton from '@/windows/main/components/ui/UiIconButton.vue';
import UiInput from '@/windows/main/components/ui/UiInput.vue';
import UiPopupSurface from '@/windows/main/components/ui/UiPopupSurface.vue';
import UiScrollbar from '@/windows/main/components/ui/UiScrollbar.vue';
import AddIcon from '@/windows/main/components/svgs/icons/AddIcon.vue';
import DeleteIcon from '@/windows/main/components/svgs/icons/DeleteIcon.vue';
import EditIcon from '@/windows/main/components/svgs/icons/EditIcon.vue';
import IconRenderer from '@/windows/main/components/ui/IconRenderer.vue';
import { notifyError, notifySuccess } from '@/windows/main/composables/useInAppNotification';
import { useConfirmDialog } from '@/windows/main/composables/useConfirmDialog';
import { useContextMenu, type ContextMenuItem } from '@/windows/main/composables/useContextMenu';
import {
  CONNECTION_LAYOUTS_CHANGED_EVENT,
  deleteConnectionLayoutConfig,
  getConnectionLayoutConfig,
  listConnectionLayoutConfigs,
  saveConnectionLayoutConfig,
  type ConnectionLayoutConfig,
  type ConnectionLayoutTarget,
} from '@/windows/main/session_layouts';
import { useGlobalStore } from '@/windows/main/stores/global_store';
import { useTerminalStore } from '@/windows/main/stores/terminal_store';
import { useAppConfigStore } from '@/windows/main/stores/app_config_store';
import { useFtpStore } from '@/windows/main/stores/ftp_store';
import { useSshStore } from '@/windows/main/stores/ssh_store';
import type {
  TerminalBackgroundConfig,
  TerminalProfileAppearance,
  TerminalLayoutMode,
  TerminalProfile,
  TerminalRendererMode,
  TerminalSessionDescriptor,
} from '@/contracts/terminal';
import { resolveThemeBackground } from '@/contracts/background';
import type { SshProfile, SshSessionDescriptor } from '@/contracts/ssh';
import type {
  WorkspaceDetachedWindowState,
  WorkspaceWindowContext,
} from '@/contracts/workspace_window';
import TerminalSearchPanel from './TerminalSearchPanel.vue';
import TerminalCardCover from './TerminalCardCover.vue';
import { useTerminalCards } from './useTerminalCards';
import TerminalToolbar from './TerminalToolbar.vue';
import TerminalProfileIcon from './TerminalProfileIcon.vue';
import TerminalViewport from './TerminalViewport.vue';
import SshSidebarTab from './SshSidebarTab.vue';
import TerminalProfileDialog from './TerminalProfileDialog.vue';
import SshKeyManagerDialog from './SshKeyManagerDialog.vue';
import SshFingerprintDialog from './SshFingerprintDialog.vue';
import PortForwardPanel from './PortForwardPanel.vue';
import PortForwardDialog from './PortForwardDialog.vue';
import { reconcilePaneOrder } from './terminal-pane-order';
import { resolveLocalTerminalAppearance } from './terminal-profile-appearance';
import { buildBalancedTreeLayout } from './terminal-tree-layout';

/**
 * Main-window terminal page.
 * This component is used exclusively in the main application window.
 * Detached (independent) terminal windows use DetachedTerminal.vue instead.
 */

const route = useRoute();
const router = useRouter();
const workspaceWindowContext = ref<WorkspaceWindowContext>({ role: 'main' });
const isDetachedWindow = computed(() => workspaceWindowContext.value.role === 'detached');

const globalStore = useGlobalStore();
const terminalStore = useTerminalStore();
const sshStore = useSshStore();
const ftpStore = useFtpStore();
const appConfigStore = useAppConfigStore();
const { open: openContextMenu } = useContextMenu();
const { show: showConfirm } = useConfirmDialog();

type MainPageLayoutExpose = {
  mainElement: HTMLElement | null;
  stageElement: HTMLElement | null;
};

const viewportRefs = new Map<string, InstanceType<typeof TerminalViewport>>();
const streamingViewportKeys = new Set<string>();
let removeSshOutputListener: (() => void) | null = null;
const searchPanelRef = ref<InstanceType<typeof TerminalSearchPanel> | null>(null);
const terminalLayoutRef = ref<MainPageLayoutExpose | null>(null);
const handledTerminalOpenRequestIds = new Set<string>();
const searchVisible = ref(false);
const searchQuery = ref('');
const searchResultIndex = ref(-1);
const searchResultCount = ref(0);
const sidebarCollapsed = ref(false);
const sidebarTab = ref<'config'>('config');
const localProfilesExpanded = ref(true);
type TerminalPaneKind = 'local' | 'ssh' | 'ssh-pending';

interface TerminalPane {
  key: string;
  kind: TerminalPaneKind;
  sessionId: string;
  profileId: string;
  title: string;
  subtitle: string;
  status: string;
  buffer: string;
  session: TerminalSessionDescriptor | SshSessionDescriptor | SshProfile;
}

interface TerminalPaneLayoutItem {
  pane: TerminalPane;
  style: Record<string, string>;
}

type PaneResizeKind = 'split' | 'master-main' | 'grid' | 'dwindle';
type PaneResizeOrientation = 'horizontal' | 'vertical';

interface TerminalPaneResizeHandle {
  id: string;
  kind: PaneResizeKind;
  orientation: PaneResizeOrientation;
  style: Record<string, string>;
  bounds?: { left: number; top: number; width: number; height: number };
  stateKey?: string;
  index?: number;
  splitIndex?: number;
  splitKey?: string;
}

interface PaneResizeInteraction {
  handle: TerminalPaneResizeHandle;
  startX: number;
  startY: number;
  startSizes: number[];
  rect: DOMRect;
}

interface PaneDragInteraction {
  pointerId: number;
  pane: TerminalPane;
  startX: number;
  startY: number;
  focusViewportOnClick: boolean;
  moved: boolean;
  originalOrder: string[];
  previewOrder: string[];
}

interface DwindleLayoutModel {
  items: TerminalPaneLayoutItem[];
  handles: TerminalPaneResizeHandle[];
}

type TerminalWorkspaceWindowState = {
  focusedTerminalPaneKey?: string;
  paneOrder?: string[];
  layoutSizeState?: Record<string, number[]>;
  masterMainRatio?: number;
  dwindleSplitRatios?: number[];
  gridSplitRatios?: Record<string, number>;
  sidebarCollapsed?: boolean;
};

const focusedTerminalPaneKey = ref('');
const paneOrder = ref<string[]>([]);
const paneDragPreviewOrder = ref<string[]>([]);
const draggingPaneKey = ref('');
const dropTargetPaneKey = ref('');
const paneDragPreview = ref({
  visible: false,
  left: 0,
  top: 0,
  title: '',
  kind: '' as TerminalPaneKind | '',
});
const layoutSizeState = ref<Record<string, number[]>>({});
const masterMainRatio = ref(66);
const dwindleSplitRatios = ref<number[]>([]);
const gridSplitRatios = ref<Record<string, number>>({});
const paneDragInteraction = ref<PaneDragInteraction | null>(null);
const resizeInteraction = ref<PaneResizeInteraction | null>(null);
const connectionLayoutConfigs = ref<ConnectionLayoutConfig[]>([]);
const saveLayoutDialogVisible = ref(false);
const saveLayoutName = ref('');
let terminalWorkspaceWindowStateReady = false;
let terminalWorkspaceWindowStateTimer: number | undefined;
let terminalWorkspaceSessionRefreshQueue = Promise.resolve();
let removeWorkspaceWindowStateListener: (() => void) | undefined;

function syncSidebarTabFromRoute() {
  const tab = Array.isArray(route.query.tab) ? route.query.tab[0] : route.query.tab;
  if (tab === 'config' || tab === 'terminal' || tab === 'ssh' || tab === 'connections') {
    sidebarTab.value = 'config';
  }
}

function routeQueryString(key: string) {
  const value = route.query[key];
  return Array.isArray(value) ? (value[0] ?? '') : typeof value === 'string' ? value : '';
}

function hasTerminalOpenRequest() {
  return (
    Boolean(
      routeQueryString('openTerminalRequestId') &&
      (routeQueryString('openLocalCwd') ||
        routeQueryString('openLocalProfileId') ||
        routeQueryString('connectSshProfileId'))
    ) ||
    Boolean(
      routeQueryString('openConnectionLayoutRequestId') &&
      routeQueryString('openConnectionLayoutId')
    )
  );
}

function activateSidebarTab() {
  sidebarTab.value = 'config';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readStringArray(value: unknown) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : null;
}

function readNumberArray(value: unknown) {
  return Array.isArray(value) &&
    value.every((item) => typeof item === 'number' && Number.isFinite(item))
    ? value
    : null;
}

function readLayoutSizeState(value: unknown) {
  if (!isPlainRecord(value)) return null;
  const next: Record<string, number[]> = {};
  for (const [key, sizes] of Object.entries(value)) {
    const parsed = readNumberArray(sizes);
    if (parsed) {
      next[key] = parsed;
    }
  }
  return next;
}

function cloneLayoutSizeState(value: Record<string, number[]>) {
  return Object.fromEntries(Object.entries(value).map(([key, sizes]) => [key, [...sizes]]));
}

async function loadTerminalWorkspaceWindowState() {
  try {
    const state = (await window.workspaceWindowApi?.getPageState('terminal')) as
      TerminalWorkspaceWindowState | null | undefined;
    if (!isPlainRecord(state)) return;

    if (typeof state.focusedTerminalPaneKey === 'string') {
      focusedTerminalPaneKey.value = state.focusedTerminalPaneKey;
    }
    const nextPaneOrder = readStringArray(state.paneOrder);
    if (nextPaneOrder) {
      paneOrder.value = nextPaneOrder;
    }
    const nextLayoutSizeState = readLayoutSizeState(state.layoutSizeState);
    if (nextLayoutSizeState) {
      layoutSizeState.value = nextLayoutSizeState;
    }
    if (typeof state.masterMainRatio === 'number' && Number.isFinite(state.masterMainRatio)) {
      masterMainRatio.value = clamp(state.masterMainRatio, 24, 76);
    }
    const nextDwindleSplitRatios = readNumberArray(state.dwindleSplitRatios);
    if (nextDwindleSplitRatios) {
      dwindleSplitRatios.value = nextDwindleSplitRatios;
    }
    if (isPlainRecord(state.gridSplitRatios)) {
      gridSplitRatios.value = Object.fromEntries(
        Object.entries(state.gridSplitRatios).filter(
          (entry): entry is [string, number] =>
            typeof entry[1] === 'number' && Number.isFinite(entry[1])
        )
      );
    }
    if (typeof state.sidebarCollapsed === 'boolean') {
      sidebarCollapsed.value = state.sidebarCollapsed;
    }
    syncActiveStoresFromFocusedPane();
  } finally {
    terminalWorkspaceWindowStateReady = true;
  }
}

function buildTerminalWorkspaceWindowStateSnapshot(): TerminalWorkspaceWindowState {
  return {
    focusedTerminalPaneKey: focusedTerminalPaneKey.value,
    paneOrder: [...paneOrder.value],
    layoutSizeState: cloneLayoutSizeState(layoutSizeState.value),
    masterMainRatio: masterMainRatio.value,
    dwindleSplitRatios: [...dwindleSplitRatios.value],
    gridSplitRatios: { ...gridSplitRatios.value },
    sidebarCollapsed: sidebarCollapsed.value,
  };
}

function persistTerminalWorkspaceWindowState() {
  if (!terminalWorkspaceWindowStateReady) return;
  void window.workspaceWindowApi
    ?.setPageState('terminal', buildTerminalWorkspaceWindowStateSnapshot())
    .catch((error) => {
      console.warn('[workspace-window] Failed to persist terminal page state:', error);
    });
}

function scheduleTerminalWorkspaceWindowStatePersist() {
  if (!terminalWorkspaceWindowStateReady) return;
  window.clearTimeout(terminalWorkspaceWindowStateTimer);
  terminalWorkspaceWindowStateTimer = window.setTimeout(persistTerminalWorkspaceWindowState, 80);
}

function refreshTerminalWorkspaceSessions() {
  const nextRefresh = terminalWorkspaceSessionRefreshQueue
    .catch((): void => undefined)
    .then(async () => {
      if (terminalStore.initialized) {
        await terminalStore.refreshSessions();
      }
      if (sshStore.initialized) {
        await sshStore.refreshSessions();
      }
      syncActiveStoresFromFocusedPane();
    });
  terminalWorkspaceSessionRefreshQueue = nextRefresh;
  return nextRefresh;
}

function handleWorkspaceWindowStateChanged(state: WorkspaceDetachedWindowState) {
  if (route.path === '/terminal' && typeof state.detached.terminal === 'boolean') {
    void refreshTerminalWorkspaceSessions().catch((error) => {
      console.warn('[workspace-window] Failed to refresh terminal sessions:', error);
    });
  }
}

watch(() => route.query.tab, syncSidebarTabFromRoute, { immediate: true });
onActivated(syncSidebarTabFromRoute);

// ── SSH dialog state ──────────────────────────────────────────

const sshProfileDialogVisible = ref(false);
const sshProfileDialogTarget = ref<SshProfile | null>(null);
const sshProfileDialogGroupId = ref('');
const profileDialogKind = ref<'local' | 'ssh'>('ssh');
const localProfileDialogTarget = ref<TerminalProfile | null>(null);
const sshKeyManagerVisible = ref(false);
const sshFingerprintVisible = ref(false);
const sshFingerprintInfo = ref({ host: '', port: 22, algorithm: '', fingerprint: '' });
const sshConnectError = ref('');
const sshConnectingProfileIds = ref<string[]>([]);
const sshLastFailedProfile = ref<SshProfile | null>(null);
/** Pending connect callback resolved after fingerprint is trusted */
let sshFingerprintResolve: (() => void) | null = null;
let sshFingerprintReject: (() => void) | null = null;

const isAnySshProfileConnecting = computed(() => sshConnectingProfileIds.value.length > 0);

function isSshProfileConnecting(profileId: string) {
  return sshConnectingProfileIds.value.includes(profileId);
}

function markSshProfileConnecting(profileId: string) {
  if (!isSshProfileConnecting(profileId)) {
    sshConnectingProfileIds.value = [...sshConnectingProfileIds.value, profileId];
  }
}

function clearSshProfileConnecting(profileId: string) {
  sshConnectingProfileIds.value = sshConnectingProfileIds.value.filter((id) => id !== profileId);
}

// ── Port forward dialog state ─────────────────────────────────
const pfDialogVisible = ref(false);
const pfDialogTarget = ref<import('@/contracts/ssh').SshPortForward | null>(null);

function openPortForwardDialog(fwd: import('@/contracts/ssh').SshPortForward | null = null) {
  pfDialogTarget.value = fwd;
  pfDialogVisible.value = true;
}

// ── SSH Password Prompt ───────────────────────────────────────
const sshPasswordPromptVisible = ref(false);
const sshPasswordPromptLabel = ref('');
const sshPasswordPromptValue = ref('');
let sshPasswordResolve: ((pwd: string | null) => void) | null = null;

function promptSshPassword(profile: SshProfile): Promise<string | null> {
  sshPasswordPromptLabel.value = `${profile.username}@${profile.host}:${profile.port}`;
  sshPasswordPromptValue.value = '';
  sshPasswordPromptVisible.value = true;
  return new Promise<string | null>((resolve) => {
    sshPasswordResolve = resolve;
  });
}

function handleSshPasswordConfirm() {
  sshPasswordPromptVisible.value = false;
  sshPasswordResolve?.(sshPasswordPromptValue.value || null);
  sshPasswordResolve = null;
}

function handleSshPasswordCancel() {
  sshPasswordPromptVisible.value = false;
  sshPasswordResolve?.(null);
  sshPasswordResolve = null;
}

function openSshProfileDialog(profile: SshProfile | null, groupId = '') {
  profileDialogKind.value = 'ssh';
  localProfileDialogTarget.value = null;
  sshProfileDialogTarget.value = profile;
  sshProfileDialogGroupId.value = profile ? '' : groupId;
  sshProfileDialogVisible.value = true;
}

function handleSshProfileSaved() {
  sshProfileDialogVisible.value = false;
  sshProfileDialogGroupId.value = '';
}

function openLocalProfileDialog(profile: TerminalProfile | null = null) {
  profileDialogKind.value = 'local';
  localProfileDialogTarget.value = profile;
  sshProfileDialogTarget.value = null;
  sshProfileDialogGroupId.value = '';
  sshProfileDialogVisible.value = true;
}

function duplicateLabel(label: string, labels: Iterable<string>) {
  const existing = new Set(labels);
  const base = `${label} 副本`;
  if (!existing.has(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base} ${index}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${base} ${Date.now()}`;
}

async function duplicateLocalProfile(profile: TerminalProfile) {
  const terminal = appConfigStore.config.features.terminal;
  const existingIds = new Set(terminalStore.profiles.map((item) => item.id));
  const baseId = `local:${Date.now().toString(36)}`;
  let id = baseId;
  let suffix = 2;
  while (existingIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  const background =
    profile.appearance?.background ?? profile.background ?? getGlobalTerminalBackground();
  const copied = {
    id,
    label: duplicateLabel(
      profile.label,
      terminalStore.profiles.map((item) => item.label)
    ),
    command: profile.command,
    args: [...profile.args],
    cwd: profile.cwd ?? '',
    env: { ...profile.env },
    configFilePath: profile.configFilePath ?? '',
    background,
    icon: profile.icon ?? '',
    admin: profile.admin === true,
    appearance: profile.appearance ?? {
      fontFamily: '',
      fontSize: 14,
      fontWeight: 400,
      background,
    },
  };
  await appConfigStore.updateConfig({
    features: { terminal: { localProfiles: [...terminal.localProfiles, copied] } },
  });
  const saved = terminalStore.profiles.find((item) => item.id === copied.id);
  if (saved) openLocalProfileDialog(saved);
}

async function deleteLocalProfile(profile: TerminalProfile) {
  const isSystemProfile = profile.source === 'system';
  const confirmed = await showConfirm({
    title: isSystemProfile ? '恢复默认配置' : '删除本地终端配置',
    message: isSystemProfile
      ? `移除“${profile.label}”的自定义修改并恢复系统默认值？`
      : `删除本地终端配置“${profile.label}”？`,
    confirmText: isSystemProfile ? '恢复默认' : '删除',
    danger: true,
  });
  if (!confirmed) return;

  const terminal = appConfigStore.config.features.terminal;
  if (isSystemProfile) {
    await appConfigStore.updateConfig({
      features: {
        terminal: {
          systemProfileOverrides: terminal.systemProfileOverrides.filter(
            (item) => item.id !== profile.id
          ),
        },
      },
    });
    return;
  }

  await appConfigStore.updateConfig({
    features: {
      terminal: {
        localProfiles: terminal.localProfiles.filter((item) => item.id !== profile.id),
        defaultProfileId: terminal.defaultProfileId === profile.id ? '' : terminal.defaultProfileId,
      },
    },
  });
}

function openLocalProfileContextMenu(profile: TerminalProfile, event: MouseEvent) {
  event.preventDefault();
  const menu: ContextMenuItem[] = [
    {
      id: `local-profile-launch-${profile.id}`,
      label: '新建会话',
      icon: AddIcon,
      action: () => void createSession(profile.id),
    },
    ...(typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
      ? [
          {
            id: `local-profile-admin-${profile.id}`,
            label: '通过管理员打开',
            icon: AddIcon,
            action: (): void => void createSession(profile.id, true),
          },
        ]
      : []),
    {
      id: `local-profile-edit-${profile.id}`,
      label: '编辑配置',
      icon: EditIcon,
      divided: true,
      action: () => openLocalProfileDialog(profile),
    },
    {
      id: `local-profile-duplicate-${profile.id}`,
      label: '复制配置',
      icon: IconRenderer,
      iconProps: { icon: 'iconify:lucide:copy', size: 14 },
      action: () => void duplicateLocalProfile(profile),
    },
    {
      id: `local-profile-default-${profile.id}`,
      label: profile.isDefault ? '当前默认配置' : '设为默认配置',
      disabled: profile.isDefault,
      action: () =>
        void appConfigStore.updateConfig({
          features: { terminal: { defaultProfileId: profile.id } },
        }),
    },
    {
      id: `local-profile-delete-${profile.id}`,
      label: profile.source === 'system' ? '恢复默认配置' : '删除配置',
      icon: DeleteIcon,
      danger: true,
      divided: true,
      action: () => void deleteLocalProfile(profile),
    },
  ];
  openContextMenu(event.clientX, event.clientY, menu);
}

function openSshProfileContextMenu(payload: { profile: SshProfile; x: number; y: number }) {
  const { profile } = payload;
  const linkedSession = sshStore.mainSessions.find((session) => session.profileId === profile.id);
  openContextMenu(payload.x, payload.y, [
    {
      id: `ssh-connect-${profile.id}`,
      label: '新建连接',
      icon: AddIcon,
      disabled: isSshProfileConnecting(profile.id),
      action: () => void handleSshConnect(profile),
    },
    ...(linkedSession
      ? [
          {
            id: `ssh-focus-${profile.id}`,
            label: '切换到已连接会话',
            action: () => handleSshFocusSession(linkedSession),
          },
        ]
      : []),
    {
      id: `ssh-edit-${profile.id}`,
      label: '编辑配置',
      icon: EditIcon,
      divided: true,
      action: () => openSshProfileDialog(profile),
    },
    {
      id: `ssh-duplicate-${profile.id}`,
      label: '复制配置',
      icon: IconRenderer,
      iconProps: { icon: 'iconify:lucide:copy', size: 14 },
      action: () => void duplicateSshProfile(profile),
    },
    {
      id: `ssh-delete-${profile.id}`,
      label: '删除配置',
      icon: DeleteIcon,
      danger: true,
      action: () => void deleteSshProfile(profile),
    },
  ]);
}

async function duplicateSshProfile(profile: SshProfile) {
  const folderId = profile.folderId ?? '';
  const copied = await sshStore.createProfile({
    label: duplicateLabel(
      profile.label,
      sshStore.profiles.map((item) => item.label)
    ),
    host: profile.host,
    port: profile.port,
    username: profile.username,
    authType: profile.authType,
    savePassword: false,
    privateKeyPath: profile.privateKeyPath,
    certificatePath: profile.certificatePath,
    hostCaKeyPath: profile.hostCaKeyPath,
    jumpHostJson: profile.jumpHostJson,
    autoReconnect: profile.autoReconnect,
    folderId: folderId || undefined,
    color: profile.color,
    tags: profile.tags,
    terminalConfigJson: profile.terminalConfigJson,
  });
  const nextSortOrder =
    sshStore.profiles
      .filter((item) => (item.folderId ?? '') === folderId && item.id !== copied.id)
      .reduce((max, item) => Math.max(max, item.sortOrder), 0) + 1;
  const orderedCopy = await sshStore.updateProfile({
    id: copied.id,
    folderId,
    sortOrder: nextSortOrder,
  });
  openSshProfileDialog(orderedCopy);
}

async function deleteSshProfile(profile: SshProfile) {
  const confirmed = await showConfirm({
    title: '删除 SSH 配置',
    message: `删除 SSH 配置“${profile.label}”？`,
    confirmText: '删除',
    danger: true,
  });
  if (confirmed) await sshStore.deleteProfile(profile.id);
}

async function handleSshConnect(
  profile: SshProfile,
  destination: 'terminal' | 'card' = 'terminal'
) {
  if (!sshStore) return;
  sshConnectError.value = '';
  markSshProfileConnecting(profile.id);
  const pendingKey = makePaneKey('ssh-pending', profile.id);
  focusedTerminalPaneKey.value = pendingKey;
  sshLastFailedProfile.value = null;

  // If password auth and password not saved, prompt the user
  let password: string | undefined;
  if (profile.authType === 'password' && !profile.savePassword) {
    const input = await promptSshPassword(profile);
    if (input === null) {
      clearSshProfileConnecting(profile.id);
      return;
    }
    password = input;
  }

  const doConnect = async (pwd?: string) =>
    sshStore!.connect({ profileId: profile.id, rows: 32, cols: 120, password: pwd });

  try {
    const descriptor = await doConnect(password);
    await applySshProfileCwd(descriptor.sessionId, profile);
    showCreatedSession('ssh', descriptor.sessionId, destination, pendingKey);
    sshConnectError.value = '';
  } catch (err: unknown) {
    const descriptor = await handleSshConnectFailure(profile, password, err, doConnect);
    if (descriptor) {
      showCreatedSession('ssh', descriptor.sessionId, destination, pendingKey);
    }
  } finally {
    clearSshProfileConnecting(profile.id);
  }
}

async function handleSshConnectFailure(
  profile: SshProfile,
  password: string | undefined,
  err: unknown,
  doConnect: (pwd?: string) => Promise<SshSessionDescriptor>
): Promise<SshSessionDescriptor | null> {
  const msg = err instanceof Error ? err.message : String(err);
  const hostVerification = extractSshHostVerification(msg);
  if (hostVerification) {
    try {
      sshFingerprintInfo.value = hostVerification;
      sshFingerprintVisible.value = true;
      await new Promise<void>((resolve, reject) => {
        sshFingerprintResolve = resolve;
        sshFingerprintReject = reject;
      });
      try {
        const descriptor = await doConnect(password);
        sshConnectError.value = '';
        return descriptor;
      } catch (retryErr) {
        showSshConnectError(profile, retryErr);
      }
    } catch {
      sshFingerprintVisible.value = false;
    }
    return null;
  }

  showSshConnectError(profile, err);
  return null;
}

function extractSshHostVerification(message: string) {
  const jsonStart = message.indexOf('{');
  if ((message.includes('unknown_host') || message.includes('mismatch')) && jsonStart !== -1) {
    try {
      const parsed = JSON.parse(message.slice(jsonStart)) as Partial<
        typeof sshFingerprintInfo.value
      >;
      if (
        typeof parsed.host === 'string' &&
        typeof parsed.port === 'number' &&
        typeof parsed.algorithm === 'string' &&
        typeof parsed.fingerprint === 'string'
      ) {
        return {
          host: parsed.host,
          port: parsed.port,
          algorithm: parsed.algorithm,
          fingerprint: parsed.fingerprint,
        };
      }
    } catch {
      // Fall through to the native colon-delimited format.
    }
  }

  const match = message.match(
    /host_verification_(?:required|mismatch):([^:]+):(\d+):([^:]+):([^\s]+)/
  );
  if (!match) return null;

  return {
    host: match[1],
    port: Number(match[2]),
    algorithm: match[3],
    fingerprint: match[4],
  };
}

function showSshConnectError(profile: SshProfile, err: unknown) {
  const raw = err instanceof Error ? err.message : String(err);
  const message = raw
    .replace(/^Error invoking remote method 'ssh:connect': Error:\s*/i, '')
    .replace(/^connect failed:\s*/i, '')
    .replace(/^host_verification_(?:required|mismatch):/i, '需要确认服务器主机指纹：')
    .trim();
  sshLastFailedProfile.value = profile;
  sshConnectError.value = `SSH 连接失败：${message || '未知错误'}`;
  notifyError(new Error(`${profile.label}: ${message || '未知错误'}`), 'SSH 连接失败', {
    dedupeKey: `ssh-connect:${profile.id}:${message || raw}`,
  });
  console.warn('[TerminalPage] SSH connect failed:', message || raw);
}

function handleSshFingerprintTrusted() {
  sshFingerprintVisible.value = false;
  sshFingerprintResolve?.();
  sshFingerprintResolve = null;
  sshFingerprintReject = null;
}

function handleSshFingerprintRejected() {
  sshFingerprintVisible.value = false;
  sshFingerprintReject?.();
  sshFingerprintResolve = null;
  sshFingerprintReject = null;
}

function handleSshFocusSession(session: SshSessionDescriptor) {
  sshConnectError.value = '';
  sshLastFailedProfile.value = null;
  focusSshSession(session.sessionId, true);
}

async function handleSshDisconnect(sessionId: string) {
  await sshStore?.disconnect(sessionId);
}

function toggleSidebar() {
  sidebarCollapsed.value = !sidebarCollapsed.value;
}

const activeSession = computed(() => terminalStore.activeSession);
const rendererMode = computed(() => appConfigStore.config.features.terminal.rendererMode);
const layoutMode = computed(() => appConfigStore.config.features.terminal.layoutMode ?? 'tabbed');
const enableBell = computed(() => appConfigStore.config.features.terminal.enableBell);
const enableSixel = computed(() => appConfigStore.config.features.terminal.enableSixel);
const colorSchemeId = computed(
  () => appConfigStore.config.features.terminal.colorSchemeId ?? 'dark-default'
);
const forwardedPortSummaries = computed(() => sshStore.runningPortForwardSummaries);
const localTerminalPanes = computed<TerminalPane[]>(() =>
  terminalStore.mainSessions.map((session) => ({
    key: makePaneKey('local', session.sessionId),
    kind: 'local',
    sessionId: session.sessionId,
    profileId: session.profileId,
    title: session.profileLabel,
    subtitle: session.cwd || '本地终端',
    status: session.status,
    buffer: terminalStore.getBuffer(session.sessionId),
    session,
  }))
);
const sshTerminalPanes = computed<TerminalPane[]>(() =>
  sshStore.mainSessions.map((session) => ({
    key: makePaneKey('ssh', session.sessionId),
    kind: 'ssh',
    sessionId: session.sessionId,
    profileId: session.profileId,
    title: session.profileLabel,
    subtitle: `${session.username}@${session.host}:${session.port}`,
    status: session.status,
    buffer: sshStore.getBuffer(session.sessionId),
    session,
  }))
);
const pendingSshTerminalPanes = computed<TerminalPane[]>(() =>
  sshConnectingProfileIds.value
    .map((profileId) => sshStore.profiles.find((profile) => profile.id === profileId))
    .filter((profile): profile is SshProfile => Boolean(profile))
    .map((profile) => ({
      key: makePaneKey('ssh-pending', profile.id),
      kind: 'ssh-pending',
      sessionId: profile.id,
      profileId: profile.id,
      title: profile.label,
      subtitle: `${profile.username}@${profile.host}:${profile.port}`,
      status: 'connecting',
      buffer: '',
      session: profile,
    }))
);
const terminalPanes = computed<TerminalPane[]>(() => [
  ...localTerminalPanes.value,
  ...pendingSshTerminalPanes.value,
  ...sshTerminalPanes.value,
]);
// Output changes the pane buffers continuously. Only add/remove/reorder should
// invalidate the board geometry or consume a reconnect mapping.
const terminalPaneKeys = computed<string[]>((previous) => {
  const keys = terminalPanes.value.map((pane) => pane.key);
  return previous?.length === keys.length && keys.every((key, i) => key === previous[i])
    ? previous
    : keys;
});
const launchers = computed(() => {
  const folders = new Map(sshStore.folders.map((folder) => [folder.id, folder.label]));
  return [
    ...terminalStore.profiles.map((profile) => ({
      key: `profile:local:${profile.id}`,
      kind: 'local' as const,
      profile,
      subtitle: profile.command || profile.id,
    })),
    ...sshStore.profiles.map((profile) => ({
      key: `profile:ssh:${profile.id}`,
      kind: 'ssh' as const,
      profile,
      group: folders.get(profile.folderId ?? ''),
      subtitle: `${profile.username}@${profile.host}:${profile.port}`,
    })),
  ];
});
const cardBoard = useTerminalCards(
  computed(() => reconcilePaneOrder(paneOrder.value, terminalPaneKeys.value)),
  computed(() => launchers.value.map((item) => item.key)),
  (key) => viewportRefs.get(key)
);
const {
  mode: viewMode,
  cards: cardMode,
  overview: cardOverview,
  expandedKey: expandedCardKey,
  viewport: cardCanvas,
  world: cardWorld,
  events: cardEvents,
  custom: customCards,
  editing: editingCard,
  panning: panningCards,
} = cardBoard;

function locateCard(event: MouseEvent) {
  const trigger = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const locations = [
    ...orderedTerminalPanes.value.map((pane) => ({
      key: pane.key,
      label: `会话 · ${pane.title} · ${pane.subtitle}`,
    })),
    ...launchers.value.map((item) => ({
      key: item.key,
      label: `${item.kind === 'local' ? '本地' : 'SSH'} · ${item.profile.label}`,
    })),
  ];
  openContextMenu(
    trigger.left,
    trigger.bottom + 4,
    locations.map(({ key, label }) => ({
      id: key,
      label,
      action: () => cardBoard.focusCard(key, true),
    }))
  );
}

const orderedTerminalPanes = computed<TerminalPane[]>(() => {
  const paneByKey = new Map(terminalPanes.value.map((pane) => [pane.key, pane]));
  const orderKeys = paneOrder.value;
  const ordered = orderKeys
    .map((key) => paneByKey.get(key))
    .filter((pane): pane is TerminalPane => Boolean(pane));
  const orderedKeys = new Set(ordered.map((pane) => pane.key));
  const appended = terminalPanes.value.filter((pane) => !orderedKeys.has(pane.key));
  return [...ordered, ...appended];
});
const activeTerminalPane = computed<TerminalPane | null>(() => {
  const panes = terminalPanes.value;
  return (
    panes.find((pane) => pane.key === (expandedCardKey.value || focusedTerminalPaneKey.value)) ??
    panes.find((pane) => pane.kind === 'ssh' && pane.sessionId === sshStore.activeSshSessionId) ??
    panes.find(
      (pane) => pane.kind === 'local' && pane.sessionId === terminalStore.activeSessionId
    ) ??
    panes.find((pane) => pane.kind === 'ssh-pending') ??
    panes[0] ??
    null
  );
});
const activeToolbarSession = computed<TerminalSessionDescriptor | null>(() => {
  const pane = activeTerminalPane.value;
  if (!pane) return null;
  if (pane.kind === 'local') {
    return pane.session as TerminalSessionDescriptor;
  }
  if (pane.kind === 'ssh-pending') {
    const profile = pane.session as SshProfile;
    return {
      sessionId: pane.sessionId,
      profileId: profile.id,
      profileLabel: profile.label,
      cwd: pane.subtitle,
      attachedTarget: 'main',
      status: 'connecting',
    };
  }

  const session = pane.session as SshSessionDescriptor;
  return {
    sessionId: session.sessionId,
    profileId: session.profileId,
    profileLabel: session.profileLabel,
    cwd: pane.subtitle,
    attachedTarget: session.attachedTarget ?? 'main',
    status: session.status,
  };
});

function terminalPaneWorkingDirectory(pane: TerminalPane) {
  return pane.kind === 'local' ? ((pane.session as TerminalSessionDescriptor).cwd ?? '') : '';
}
const visibleTerminalPanes = computed<TerminalPane[]>(() => {
  const activePane = activeTerminalPane.value;
  if (!cardMode.value && layoutMode.value === 'tabbed') {
    return activePane ? [activePane] : [];
  }

  return orderedTerminalPanes.value;
});
const gridColumnCount = computed(() => {
  const count = visibleTerminalPanes.value.length;
  return Math.max(1, Math.ceil(Math.sqrt(count)));
});
const gridRowCount = computed(() => {
  const count = visibleTerminalPanes.value.length;
  return Math.max(1, Math.ceil(count / gridColumnCount.value));
});
const masterStackCount = computed(() => Math.max(0, visibleTerminalPanes.value.length - 1));
const terminalPaneWorkspaceStyle = computed<Record<string, string>>(() => {
  if (cardMode.value) return {};
  const count = visibleTerminalPanes.value.length;
  if (layoutMode.value === 'split-horizontal') {
    return {
      gridTemplateRows: toGridTemplate(ensureLayoutSizes('split-horizontal:rows', count)),
      gridTemplateColumns: 'minmax(0, 1fr)',
    };
  }

  if (layoutMode.value === 'split-vertical') {
    return {
      gridTemplateColumns: toGridTemplate(ensureLayoutSizes('split-vertical:columns', count)),
      gridTemplateRows: 'minmax(0, 1fr)',
    };
  }

  if (layoutMode.value === 'master-stack' && count > 1) {
    return {
      gridTemplateColumns: `${masterMainRatio.value}% ${100 - masterMainRatio.value}%`,
      gridTemplateRows: toGridTemplate(
        ensureLayoutSizes('master-stack:stack-rows', masterStackCount.value)
      ),
    };
  }

  if (layoutMode.value === 'grid') {
    return {
      display: 'block',
    };
  }

  return {};
});
const dwindleLayoutModel = computed<DwindleLayoutModel>(() =>
  buildDwindleLayout(visibleTerminalPanes.value)
);
const gridLayoutModel = computed(() =>
  buildBalancedTreeLayout(
    visibleTerminalPanes.value,
    (splitKey) => gridSplitRatios.value[splitKey],
    (pane) => pane.key
  )
);
const terminalPaneLayoutItems = computed<TerminalPaneLayoutItem[]>(() => {
  if (cardMode.value) {
    return orderedTerminalPanes.value.map((pane) => ({
      pane,
      style: cardBoard.styleFor(pane.key),
    }));
  }
  if (layoutMode.value === 'dwindle') {
    return dwindleLayoutModel.value.items;
  }

  if (layoutMode.value === 'grid') {
    return gridLayoutModel.value.items.map(({ item, rect }) => ({
      pane: item,
      style: {
        left: `${rect.left}%`,
        top: `${rect.top}%`,
        width: `${rect.width}%`,
        height: `${rect.height}%`,
      },
    }));
  }

  return visibleTerminalPanes.value.map((pane, index) => ({
    pane,
    style: getGridPaneStyle(index),
  }));
});
const terminalPaneResizeHandles = computed<TerminalPaneResizeHandle[]>(() => {
  const count = visibleTerminalPanes.value.length;
  if (cardMode.value || count <= 1 || layoutMode.value === 'tabbed') {
    return [];
  }

  if (layoutMode.value === 'split-horizontal') {
    return buildLinearResizeHandles('split-horizontal:rows', 'horizontal');
  }

  if (layoutMode.value === 'split-vertical') {
    return buildLinearResizeHandles('split-vertical:columns', 'vertical');
  }

  if (layoutMode.value === 'master-stack') {
    const handles: TerminalPaneResizeHandle[] = [
      {
        id: 'master-stack:main',
        kind: 'master-main',
        orientation: 'vertical',
        style: {
          left: `${masterMainRatio.value}%`,
          top: '0%',
          height: '100%',
        },
      },
    ];
    return [
      ...handles,
      ...buildLinearResizeHandles('master-stack:stack-rows', 'horizontal', {
        left: `${masterMainRatio.value}%`,
        width: `${100 - masterMainRatio.value}%`,
      }),
    ];
  }

  if (layoutMode.value === 'grid') {
    return gridLayoutModel.value.handles.map((handle) => ({
      id: `grid:${handle.splitKey}`,
      kind: 'grid',
      orientation: handle.orientation,
      bounds: handle.bounds,
      splitKey: handle.splitKey,
      style:
        handle.orientation === 'vertical'
          ? {
              left: `${handle.splitPosition}%`,
              top: `${handle.bounds.top}%`,
              height: `${handle.bounds.height}%`,
            }
          : {
              top: `${handle.splitPosition}%`,
              left: `${handle.bounds.left}%`,
              width: `${handle.bounds.width}%`,
            },
    }));
  }

  if (layoutMode.value === 'dwindle') {
    return dwindleLayoutModel.value.handles;
  }

  return [];
});
const activeSshSessionForPane = computed(() =>
  activeTerminalPane.value?.kind === 'ssh'
    ? (activeTerminalPane.value.session as SshSessionDescriptor)
    : null
);
const activeSshProfile = computed(() =>
  activeSshSessionForPane.value
    ? (sshStore.profiles.find(
        (profile) => profile.id === activeSshSessionForPane.value?.profileId
      ) ?? null)
    : null
);
/** Whether the active viewport is for an SSH session */
const isSshMode = computed(() => activeTerminalPane.value?.kind === 'ssh');
watch(
  () => sshStore.activeSshSessionId,
  (sessionId) => {
    if (sessionId || activeSession.value) {
      return;
    }

    sshStore.togglePortForwardPanel(false);
  }
);

watch(terminalPaneKeys, (keys) => {
  const replacements = Object.fromEntries(
    Object.entries(sshStore.consumeSessionReplacements()).map(([from, to]) => [
      makePaneKey('ssh', from),
      makePaneKey('ssh', to),
    ])
  );
  if (replacements[focusedTerminalPaneKey.value]) {
    focusedTerminalPaneKey.value = replacements[focusedTerminalPaneKey.value];
  }
  cardBoard.reconcile(keys, replacements);
  const activePane = activeTerminalPane.value;
  paneOrder.value = reconcilePaneOrder(paneOrder.value, keys, replacements);

  if (!activePane) {
    focusedTerminalPaneKey.value = '';
    return;
  }

  if (!keys.includes(focusedTerminalPaneKey.value)) {
    focusedTerminalPaneKey.value = activePane.key;
  }
});

// Background config derived from the active local terminal profile, falling back to global app config.
function getGlobalTerminalBackground(): TerminalBackgroundConfig {
  return {
    type: appConfigStore.config.features.terminal.viewportBgType ?? 'color',
    color: appConfigStore.config.features.terminal.viewportBgColor ?? '',
    image: appConfigStore.config.features.terminal.viewportBgImage ?? '',
    video: appConfigStore.config.features.terminal.viewportBgVideo ?? '',
    style: appConfigStore.config.features.terminal.viewportBgStyle ?? {},
  };
}

function resolveTerminalBackground(background: TerminalBackgroundConfig): TerminalBackgroundConfig {
  const resolved = resolveThemeBackground(
    {
      type: background.type,
      color: background.color,
      image: background.image,
      video: background.video,
      backgroundStyle: background.style,
    },
    appConfigStore.config.appearance.theme
  );
  return {
    type: resolved.type,
    color: resolved.color,
    image: resolved.image,
    video: resolved.video,
    style: resolved.backgroundStyle,
  };
}

function makePaneKey(kind: TerminalPaneKind, sessionId: string) {
  return `${kind}:${sessionId}`;
}

function parsePaneKey(key: string): { kind: TerminalPaneKind; sessionId: string } | null {
  const index = key.indexOf(':');
  if (index <= 0) return null;
  const kind = key.slice(0, index);
  const sessionId = key.slice(index + 1);
  if ((kind !== 'local' && kind !== 'ssh' && kind !== 'ssh-pending') || !sessionId) {
    return null;
  }
  return { kind, sessionId };
}

function isTerminalViewportInstance(
  value: unknown
): value is InstanceType<typeof TerminalViewport> {
  return (
    Boolean(value) &&
    typeof (value as { focus?: unknown }).focus === 'function' &&
    typeof (value as { clear?: unknown }).clear === 'function'
  );
}

function setViewportRef(key: string, instance: unknown) {
  if (isTerminalViewportInstance(instance)) {
    viewportRefs.set(key, instance);
    return;
  }
  streamingViewportKeys.delete(key);
  viewportRefs.delete(key);
}

function handleViewportReady(key: string) {
  streamingViewportKeys.add(key);
  const pane = terminalPanes.value.find((item) => item.key === key);
  if (pane?.kind === 'ssh') {
    const viewport = viewportRefs.get(key);
    const history = sshStore.getBuffer(pane.sessionId);
    if (viewport && history) viewport.writeOutput(history);
  }
}

function handleSshOutput(event: { sessionId: string; data?: string; clear?: boolean }) {
  const key = makePaneKey('ssh', event.sessionId);
  if (!streamingViewportKeys.has(key)) return;
  const viewport = viewportRefs.get(key);
  if (!viewport) return;
  if (event.clear) viewport.clearOutput();
  else if (event.data) viewport.writeOutput(event.data);
}

function getActiveViewportRef() {
  const key = activeTerminalPane.value?.key;
  return key ? (viewportRefs.get(key) ?? null) : null;
}

function refitTerminalViewports() {
  viewportRefs.forEach((viewport) => {
    (viewport as { refit?: () => void }).refit?.();
  });
}

function restoreTerminalViewports() {
  viewportRefs.forEach((viewport) => {
    (viewport as { restoreViewport?: () => void }).restoreViewport?.();
  });
}

function toGridTemplate(sizes: number[]) {
  return sizes.map((size) => `minmax(0, ${size}fr)`).join(' ');
}

function ensureLayoutSizes(key: string, count: number) {
  if (count <= 0) return [];
  const current = layoutSizeState.value[key] ?? [];
  if (current.length === count && current.every((size) => size > 0)) {
    return current;
  }

  const next = Array.from({ length: count }, (_, index) => current[index] || 1);
  layoutSizeState.value = {
    ...layoutSizeState.value,
    [key]: normalizeSizes(next),
  };
  return layoutSizeState.value[key];
}

function normalizeSizes(sizes: number[]) {
  const safeSizes = sizes.map((size) => Math.max(0.1, Number.isFinite(size) ? size : 1));
  const total = safeSizes.reduce((sum, size) => sum + size, 0) || 1;
  return safeSizes.map((size) => size / total);
}

function updateLayoutSizes(key: string, sizes: number[]) {
  layoutSizeState.value = {
    ...layoutSizeState.value,
    [key]: normalizeSizes(sizes),
  };
}

function getGridPaneStyle(index: number): Record<string, string> {
  if (layoutMode.value === 'master-stack' && visibleTerminalPanes.value.length > 1) {
    if (index === 0) {
      return {
        gridColumn: '1',
        gridRow: `1 / ${masterStackCount.value + 1}`,
      };
    }

    return {
      gridColumn: '2',
      gridRow: `${index} / ${index + 1}`,
    };
  }

  return {};
}

function buildLinearResizeHandles(
  stateKey: string,
  orientation: PaneResizeOrientation,
  bounds: Record<string, string> = {}
): TerminalPaneResizeHandle[] {
  const sizes = ensureLayoutSizes(
    stateKey,
    stateKey === 'grid:columns'
      ? gridColumnCount.value
      : stateKey === 'grid:rows'
        ? gridRowCount.value
        : stateKey === 'master-stack:stack-rows'
          ? masterStackCount.value
          : visibleTerminalPanes.value.length
  );

  if (sizes.length <= 1) return [];

  let offset = 0;
  return sizes.slice(0, -1).map((size, index) => {
    offset += size;
    const percent = offset * 100;
    return {
      id: `${stateKey}:${index}`,
      kind: stateKey.startsWith('grid') ? 'grid' : 'split',
      orientation,
      stateKey,
      index,
      style:
        orientation === 'vertical'
          ? { left: `${percent}%`, top: '0%', height: '100%', ...bounds }
          : { top: `${percent}%`, left: '0%', width: '100%', ...bounds },
    };
  });
}

function buildDwindleLayout(panes: TerminalPane[]): DwindleLayoutModel {
  const rects: Record<string, string>[] = [];
  const handles: TerminalPaneResizeHandle[] = [];
  let left = 0;
  let top = 0;
  let width = 100;
  let height = 100;

  panes.forEach((pane, index) => {
    const isLast = index === panes.length - 1;
    if (isLast) {
      rects.push(toDwindleStyle(left, top, width, height));
      return;
    }

    const ratio = ensureDwindleRatio(index);
    if (index % 2 === 0) {
      const paneWidth = width * ratio;
      rects.push(toDwindleStyle(left, top, paneWidth, height));
      handles.push({
        id: `dwindle:${index}`,
        kind: 'dwindle',
        orientation: 'vertical',
        splitIndex: index,
        bounds: { left, top, width, height },
        style: {
          left: `${left + paneWidth}%`,
          top: `${top}%`,
          height: `${height}%`,
        },
      });
      left += paneWidth;
      width -= paneWidth;
    } else {
      const paneHeight = height * ratio;
      rects.push(toDwindleStyle(left, top, width, paneHeight));
      handles.push({
        id: `dwindle:${index}`,
        kind: 'dwindle',
        orientation: 'horizontal',
        splitIndex: index,
        bounds: { left, top, width, height },
        style: {
          left: `${left}%`,
          top: `${top + paneHeight}%`,
          width: `${width}%`,
        },
      });
      top += paneHeight;
      height -= paneHeight;
    }
  });

  return {
    items: panes.map((pane, index) => ({ pane, style: rects[index] ?? {} })),
    handles,
  };
}

function ensureDwindleRatio(index: number) {
  const current = dwindleSplitRatios.value[index];
  if (typeof current === 'number' && Number.isFinite(current)) {
    return current;
  }

  const next = [...dwindleSplitRatios.value];
  next[index] = 0.5;
  dwindleSplitRatios.value = next;
  return 0.5;
}

function toDwindleStyle(left: number, top: number, width: number, height: number) {
  return {
    left: `${left}%`,
    top: `${top}%`,
    width: `${width}%`,
    height: `${height}%`,
  };
}

function getDefaultTerminalAppearance(): TerminalProfileAppearance {
  return {
    fontFamily: 'Consolas, "Cascadia Mono", "JetBrains Mono", monospace',
    fontSize: 14,
    fontWeight: 400,
    background: getGlobalTerminalBackground(),
  };
}

function parseSshTerminalAppearance(profile: SshProfile | null): TerminalProfileAppearance | null {
  if (!profile?.terminalConfigJson) return null;
  try {
    const value = JSON.parse(profile.terminalConfigJson) as Record<string, unknown>;
    const appearance = (value.appearance ?? value) as Record<string, unknown>;
    const background = (appearance.background ?? value.background) as
      TerminalBackgroundConfig | undefined;
    if (appearance.backgroundMode === 'global') {
      return {
        ...getDefaultTerminalAppearance(),
        fontFamily:
          typeof appearance.fontFamily === 'string'
            ? appearance.fontFamily
            : getDefaultTerminalAppearance().fontFamily,
        fontSize:
          typeof appearance.fontSize === 'number'
            ? appearance.fontSize
            : getDefaultTerminalAppearance().fontSize,
        fontWeight:
          typeof appearance.fontWeight === 'number'
            ? appearance.fontWeight
            : getDefaultTerminalAppearance().fontWeight,
      };
    }
    return {
      fontFamily:
        typeof appearance.fontFamily === 'string'
          ? appearance.fontFamily
          : getDefaultTerminalAppearance().fontFamily,
      fontSize:
        typeof appearance.fontSize === 'number'
          ? appearance.fontSize
          : getDefaultTerminalAppearance().fontSize,
      fontWeight:
        typeof appearance.fontWeight === 'number'
          ? appearance.fontWeight
          : getDefaultTerminalAppearance().fontWeight,
      background: background?.type ? background : getDefaultTerminalAppearance().background,
    };
  } catch {
    return null;
  }
}

function resolvePaneAppearance(pane: TerminalPane): TerminalProfileAppearance {
  if (pane.kind === 'local') {
    const profile = terminalStore.profiles.find((item) => item.id === pane.profileId);
    if (profile?.appearance) {
      return resolveLocalTerminalAppearance(
        profile,
        getGlobalTerminalBackground(),
        getDefaultTerminalAppearance().fontFamily
      );
    }
    if (
      profile?.background &&
      (profile.background.color || profile.background.image || profile.background.video)
    )
      return { ...getDefaultTerminalAppearance(), background: profile.background };
  }
  if (pane.kind === 'ssh') {
    const appearance = parseSshTerminalAppearance(
      sshStore.profiles.find((profile) => profile.id === pane.profileId) ?? null
    );
    if (appearance) return appearance;
  }
  return getDefaultTerminalAppearance();
}

function resolvePaneBackground(pane: TerminalPane) {
  return resolveTerminalBackground(resolvePaneAppearance(pane).background);
}

function paneHasCustomBg(pane: TerminalPane) {
  const background = resolvePaneBackground(pane);
  if (background.type === 'image' && background.image) return true;
  if (background.type === 'video' && background.video) return true;
  if (background.type === 'color' && background.color) return true;
  return false;
}

async function initializePage() {
  await terminalStore.ensureSession();
}

async function createSession(
  profileId?: string,
  forceAdmin = false,
  destination: 'terminal' | 'card' = 'terminal'
) {
  const requestedProfileId =
    profileId || appConfigStore.config.features.terminal.defaultProfileId || undefined;
  const previousKey = focusedTerminalPaneKey.value;
  let session;
  try {
    session = await terminalStore.createSession({
      profileId: requestedProfileId,
      ...(forceAdmin ? { admin: true } : {}),
    });
  } catch (error) {
    notifyError(error, forceAdmin ? '管理员终端启动失败' : '打开终端失败');
    return;
  }
  if (appConfigStore.config.features.terminal.detachToWindowByDefault) {
    await terminalStore.detachToWindow(session.sessionId);
    return;
  }
  showCreatedSession('local', session.sessionId, destination, previousKey);
}

function showCreatedSession(
  kind: 'local' | 'ssh',
  id: string,
  destination: 'terminal' | 'card',
  previousKey: string
) {
  // A slow connection may finish while the user is already typing in another card.
  const key = makePaneKey(kind, id);
  const current = focusedTerminalPaneKey.value;
  if (
    destination === 'card' &&
    (expandedCardKey.value || (current && current !== previousKey && current !== key))
  )
    return;
  const inline = destination === 'card' && cardOverview.value;
  if (kind === 'local') focusLocalSession(id, !inline);
  else focusSshSession(id, !inline);
  if (inline) cardBoard.focusCard(key);
}

function onCardViewportPointerDown(event: PointerEvent, pane: TerminalPane) {
  if (!cardOverview.value) return;
  event.stopPropagation();
  cardBoard.stopPanning();
  focusPane(pane, false);
}

function focusLocalSession(sessionId: string, focusViewport = false) {
  terminalStore.focusSession(sessionId);
  focusedTerminalPaneKey.value = makePaneKey('local', sessionId);
  if (focusViewport) {
    void focusActiveTerminalViewport();
  }
}

function focusSshSession(sessionId: string, focusViewport = false) {
  sshStore.focusSession(sessionId);
  focusedTerminalPaneKey.value = makePaneKey('ssh', sessionId);
  sshConnectError.value = '';
  sshLastFailedProfile.value = null;
  if (focusViewport) {
    void focusActiveTerminalViewport();
  }
}

function focusPane(pane: TerminalPane, focusViewport = true) {
  if (pane.kind === 'ssh-pending') {
    focusedTerminalPaneKey.value = pane.key;
    return;
  }
  if (pane.kind === 'ssh') {
    focusSshSession(pane.sessionId, focusViewport);
    return;
  }
  focusLocalSession(pane.sessionId, focusViewport);
}

function syncActiveStoresFromFocusedPane() {
  const parsed = parsePaneKey(focusedTerminalPaneKey.value);
  if (!parsed) return;
  if (parsed.kind === 'local') {
    terminalStore.focusSession(parsed.sessionId);
  } else if (parsed.kind === 'ssh') {
    sshStore.focusSession(parsed.sessionId);
  }
}

function loadConnectionLayoutConfigs() {
  connectionLayoutConfigs.value = listConnectionLayoutConfigs('terminal');
}

function targetKeyForTerminalLayout(target: ConnectionLayoutTarget, sessionId: string) {
  if (target.surface !== 'terminal') return '';
  return makePaneKey(target.kind === 'ssh' ? 'ssh' : 'local', sessionId);
}

function snapshotTerminalTarget(pane: TerminalPane): ConnectionLayoutTarget | null {
  if (pane.kind === 'ssh-pending') return null;
  if (pane.kind === 'local') {
    const session = pane.session as TerminalSessionDescriptor;
    return {
      surface: 'terminal',
      kind: 'local',
      profileId: session.profileId,
      cwd: session.cwd,
      label: pane.title,
    };
  }

  const session = pane.session as SshSessionDescriptor;
  return {
    surface: 'terminal',
    kind: 'ssh',
    profileId: session.profileId,
    cwd: sshStore.getSessionWorkingDirectory(session.sessionId),
    label: session.profileLabel,
  };
}

function defaultTerminalLayoutName() {
  return `终端布局 ${new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
}

function openSaveTerminalLayoutDialog() {
  if (!orderedTerminalPanes.value.some((pane) => pane.kind !== 'ssh-pending')) {
    console.warn('[terminal-layout] Skip saving an empty layout.');
    return;
  }
  saveLayoutName.value = defaultTerminalLayoutName();
  saveLayoutDialogVisible.value = true;
}

function saveCurrentTerminalConnectionLayout() {
  const targets = orderedTerminalPanes.value
    .map(snapshotTerminalTarget)
    .filter((target): target is ConnectionLayoutTarget => Boolean(target));
  if (!targets.length) {
    console.warn('[terminal-layout] Skip saving an empty layout.');
    return;
  }

  const name = saveLayoutName.value.trim() || defaultTerminalLayoutName();

  saveConnectionLayoutConfig({
    name,
    surface: 'terminal',
    targets,
    viewState: {
      layoutMode: layoutMode.value,
      order: orderedTerminalPanes.value.map((pane) => pane.key),
      layoutSizeState: layoutSizeState.value,
      masterMainRatio: masterMainRatio.value,
      dwindleSplitRatios: dwindleSplitRatios.value,
    },
  });
  loadConnectionLayoutConfigs();
  saveLayoutDialogVisible.value = false;
}

function deleteTerminalConnectionLayout(layoutId: string) {
  if (!layoutId) return;
  const layout = getConnectionLayoutConfig(layoutId);
  deleteConnectionLayoutConfig(layoutId);
  loadConnectionLayoutConfigs();
  notifySuccess(`${layout?.name ?? '连接布局'} 已删除。`, '连接布局已删除');
}

async function replaceExistingTerminalConnections() {
  const localSessionIds = terminalStore.mainSessions.map((session) => session.sessionId);
  const sshSessionIds = sshStore.mainSessions.map((session) => session.sessionId);
  await Promise.all([
    ...localSessionIds.map((sessionId) => terminalStore.killSession(sessionId)),
    ...sshSessionIds.map((sessionId) => sshStore.disconnect(sessionId)),
  ]);
  paneOrder.value = [];
  focusedTerminalPaneKey.value = '';
  layoutSizeState.value = {};
  dwindleSplitRatios.value = [];
  masterMainRatio.value = 66;
}

async function openTerminalTargetFromConnectionLayout(target: ConnectionLayoutTarget) {
  if (target.surface !== 'terminal') return '';

  if (target.kind === 'local') {
    const session = await terminalStore.createSession({
      profileId: target.profileId || undefined,
      cwd: target.cwd || undefined,
    });
    focusLocalSession(session.sessionId, false);
    return targetKeyForTerminalLayout(target, session.sessionId);
  }

  const existing = sshStore.sessions.find(
    (session) => session.profileId === target.profileId && session.status === 'connected'
  );
  if (existing) {
    focusSshSession(existing.sessionId, false);
    await cdSshSession(existing.sessionId, target.cwd ?? '');
    return targetKeyForTerminalLayout(target, existing.sessionId);
  }

  const beforeSessionIds = new Set(sshStore.sessions.map((session) => session.sessionId));
  const profile = sshStore.profiles.find((item) => item.id === target.profileId);
  if (!profile) return '';

  await handleSshConnect(profile);
  const created =
    [...sshStore.sessions]
      .reverse()
      .find(
        (session) =>
          session.profileId === target.profileId && !beforeSessionIds.has(session.sessionId)
      ) ?? null;
  if (!created) return '';

  await cdSshSession(created.sessionId, target.cwd ?? '');
  return targetKeyForTerminalLayout(target, created.sessionId);
}

async function openTerminalConnectionLayout(layoutId: string) {
  const layout = getConnectionLayoutConfig(layoutId);
  if (!layout || layout.surface !== 'terminal') {
    console.warn(`[terminal-layout] Layout not found: ${layoutId}`);
    return;
  }

  try {
    await terminalStore.initialize();
    await sshStore.initialize();
    await replaceExistingTerminalConnections();
    const desiredKeys = (
      await Promise.all(
        layout.targets.map((target) => openTerminalTargetFromConnectionLayout(target))
      )
    ).filter(Boolean);

    if (layout.viewState.layoutSizeState) {
      layoutSizeState.value = layout.viewState.layoutSizeState;
    }
    if (typeof layout.viewState.masterMainRatio === 'number') {
      masterMainRatio.value = layout.viewState.masterMainRatio;
    }
    if (layout.viewState.dwindleSplitRatios?.length) {
      dwindleSplitRatios.value = layout.viewState.dwindleSplitRatios;
    }
    paneOrder.value = [
      ...desiredKeys.filter(Boolean),
      ...paneOrder.value.filter((key) => !desiredKeys.includes(key)),
    ];
    await updateLayoutMode(layout.viewState.layoutMode);
  } catch (error) {
    console.warn('[terminal-layout] Failed to open layout:', error);
  }
}

function sshProfileCwd(profile: SshProfile) {
  if (!profile.terminalConfigJson) return '';
  try {
    const value = JSON.parse(profile.terminalConfigJson) as { cwd?: unknown };
    return typeof value.cwd === 'string' ? value.cwd.trim() : '';
  } catch {
    return '';
  }
}

async function applySshProfileCwd(sessionId: string, profile: SshProfile) {
  const cwd = sshProfileCwd(profile);
  if (cwd) await cdSshSession(sessionId, cwd);
}

function shellQuote(path: string) {
  return `'${path.replaceAll("'", `'"'"'`)}'`;
}

async function cdSshSession(sessionId: string, cwd: string) {
  if (!cwd.trim()) return;
  try {
    await sshStore.write(sessionId, `cd ${shellQuote(cwd)}\n`);
  } catch (error) {
    if (isSshSessionClosedError(error)) {
      sshStore.markSessionUnavailable(sessionId, getErrorMessage(error));
      return;
    }
    notifyError(error, '切换 SSH 目录失败');
  }
}

async function handleTerminalOpenRequestFromRoute() {
  if (route.path !== '/terminal') return;
  const layoutRequestId = routeQueryString('openConnectionLayoutRequestId');
  const layoutId = routeQueryString('openConnectionLayoutId');
  if (
    layoutRequestId &&
    layoutId &&
    !handledTerminalOpenRequestIds.has(`layout:${layoutRequestId}`)
  ) {
    handledTerminalOpenRequestIds.add(`layout:${layoutRequestId}`);
    await openTerminalConnectionLayout(layoutId);
    return;
  }

  const requestId = routeQueryString('openTerminalRequestId');
  if (!requestId || handledTerminalOpenRequestIds.has(requestId)) return;

  const localCwd = routeQueryString('openLocalCwd');
  const localProfileId = routeQueryString('openLocalProfileId');
  const sshProfileId = routeQueryString('connectSshProfileId');
  const cwd = routeQueryString('cwd');
  if (!localCwd && !localProfileId && !sshProfileId) return;

  handledTerminalOpenRequestIds.add(requestId);

  try {
    if (localCwd || localProfileId) {
      await terminalStore.initialize();
      if (localProfileId) {
        await createSession(localProfileId);
      } else {
        const session = await terminalStore.createSession({ cwd: localCwd });
        focusLocalSession(session.sessionId, true);
      }
      return;
    }

    await sshStore.initialize();
    const existing = sshStore.sessions.find(
      (session) => session.profileId === sshProfileId && session.status === 'connected'
    );
    if (existing) {
      focusSshSession(existing.sessionId, true);
      await cdSshSession(existing.sessionId, cwd);
      return;
    }

    const profile = sshStore.profiles.find((item) => item.id === sshProfileId);
    if (!profile) {
      sshConnectError.value = '找不到对应的 SSH 配置，无法打开终端。';
      return;
    }

    await handleSshConnect(profile);
    const connectedSession =
      sshStore.sessions.find(
        (session) =>
          session.profileId === profile.id &&
          session.status === 'connected' &&
          session.sessionId === sshStore.activeSshSessionId
      ) ??
      sshStore.sessions.find(
        (session) => session.profileId === profile.id && session.status === 'connected'
      );
    if (connectedSession) {
      await cdSshSession(connectedSession.sessionId, cwd);
    }
  } catch (error) {
    notifyError(error, '打开终端失败');
  }
}

function startPanePointerDrag(
  event: PointerEvent,
  pane: TerminalPane,
  focusViewportOnClick = false
) {
  if (orderedTerminalPanes.value.length <= 1 || event.button !== 0) return;
  if (event.target instanceof Element) {
    const control = event.target.closest('button, input, textarea, select, a');
    if (control && control !== event.currentTarget) {
      return;
    }
  }

  const currentOrder = orderedTerminalPanes.value.map((item) => item.key);
  paneDragInteraction.value = {
    pointerId: event.pointerId,
    pane,
    startX: event.clientX,
    startY: event.clientY,
    focusViewportOnClick,
    moved: false,
    originalOrder: currentOrder,
    previewOrder: currentOrder,
  };
  window.addEventListener('pointermove', handlePanePointerMove, true);
  window.addEventListener('pointerup', finishPanePointerDrag, true);
  window.addEventListener('pointercancel', cancelPanePointerDrag, true);
}

function handlePanePointerMove(event: PointerEvent) {
  const interaction = paneDragInteraction.value;
  if (!interaction || interaction.pointerId !== event.pointerId) return;

  const deltaX = event.clientX - interaction.startX;
  const deltaY = event.clientY - interaction.startY;
  if (!interaction.moved && Math.hypot(deltaX, deltaY) < 4) {
    return;
  }

  event.preventDefault();
  if (!interaction.moved) {
    interaction.moved = true;
    draggingPaneKey.value = interaction.pane.key;
    dropTargetPaneKey.value = interaction.pane.key;
    paneDragPreviewOrder.value = interaction.previewOrder;
    document.body.classList.add('terminal-pane-dragging-active');
  }

  updatePaneDragPreview(event.clientX, event.clientY, interaction.pane);
  const dropTarget = findPaneDropTargetAtPoint(event.clientX, event.clientY);
  if (!dropTarget) {
    interaction.previewOrder = interaction.originalOrder;
    paneDragPreviewOrder.value = interaction.previewOrder;
    dropTargetPaneKey.value = '';
    return;
  }

  const nextOrder =
    dropTarget.key === draggingPaneKey.value
      ? interaction.originalOrder
      : makePanePreviewOrder(
          interaction.originalOrder,
          draggingPaneKey.value,
          dropTarget.key,
          dropTarget.insertAfter
        );
  if (!areStringArraysEqual(nextOrder, interaction.previewOrder)) {
    interaction.previewOrder = nextOrder;
    paneDragPreviewOrder.value = nextOrder;
  }
  dropTargetPaneKey.value = dropTarget.key;
}

function finishPanePointerDrag(event: PointerEvent) {
  const interaction = paneDragInteraction.value;
  if (!interaction || interaction.pointerId !== event.pointerId) return;

  if (interaction.moved && interaction.previewOrder.length) {
    paneOrder.value = interaction.previewOrder;
  }
  const shouldFocus = !interaction.moved;
  const pane = interaction.pane;
  clearPaneDragState();
  removePaneDragListeners();
  if (shouldFocus) {
    focusPane(pane, interaction.focusViewportOnClick);
  }
}

function cancelPanePointerDrag() {
  clearPaneDragState();
  removePaneDragListeners();
}

function removePaneDragListeners() {
  window.removeEventListener('pointermove', handlePanePointerMove, true);
  window.removeEventListener('pointerup', finishPanePointerDrag, true);
  window.removeEventListener('pointercancel', cancelPanePointerDrag, true);
}

function clearPaneDragState() {
  paneDragInteraction.value = null;
  paneDragPreviewOrder.value = [];
  draggingPaneKey.value = '';
  dropTargetPaneKey.value = '';
  paneDragPreview.value = {
    ...paneDragPreview.value,
    visible: false,
  };
  document.body.classList.remove('terminal-pane-dragging-active');
}

function makePanePreviewOrder(
  order: string[],
  sourceKey: string,
  targetKey: string,
  insertAfter: boolean
) {
  if (!sourceKey || !targetKey || sourceKey === targetKey) return order;
  const keys = [...order];
  const sourceIndex = keys.indexOf(sourceKey);
  const targetIndex = keys.indexOf(targetKey);
  if (sourceIndex < 0 || targetIndex < 0) return keys;

  keys.splice(sourceIndex, 1);
  const adjustedTargetIndex = keys.indexOf(targetKey);
  keys.splice(adjustedTargetIndex + (insertAfter ? 1 : 0), 0, sourceKey);
  return keys;
}

function areStringArraysEqual(left: string[], right: string[]) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function updatePaneDragPreview(clientX: number, clientY: number, pane?: TerminalPane) {
  const draggedPane = orderedTerminalPanes.value.find((item) => item.key === draggingPaneKey.value);
  const sourcePane = draggedPane ?? pane ?? null;
  paneDragPreview.value = {
    visible: true,
    left: clientX + 14,
    top: clientY + 14,
    title: sourcePane?.title ?? paneDragPreview.value.title,
    kind: sourcePane?.kind ?? paneDragPreview.value.kind,
  };
}

function findPaneDropTargetAtPoint(
  clientX: number,
  clientY: number
): { key: string; insertAfter: boolean } | null {
  const target = document.elementFromPoint(clientX, clientY);
  if (!(target instanceof Element)) return null;
  const paneElement = target.closest<HTMLElement>('[data-terminal-pane-key]');
  const key = paneElement?.dataset.terminalPaneKey ?? '';
  if (!key) return null;
  const rect = paneElement.getBoundingClientRect();
  const useHorizontalAxis = rect.width >= rect.height;
  const insertAfter = useHorizontalAxis
    ? clientX > rect.left + rect.width / 2
    : clientY > rect.top + rect.height / 2;
  return { key, insertAfter };
}

function startPaneResize(event: PointerEvent, handle: TerminalPaneResizeHandle) {
  const workspace = terminalLayoutRef.value?.stageElement?.querySelector(
    '.terminal-pane-workspace'
  );
  if (!(workspace instanceof HTMLElement)) return;

  event.preventDefault();
  event.stopPropagation();

  resizeInteraction.value = {
    handle,
    startX: event.clientX,
    startY: event.clientY,
    startSizes: handle.stateKey
      ? [...ensureLayoutSizes(handle.stateKey, getResizeStateCount(handle.stateKey))]
      : [],
    rect: workspace.getBoundingClientRect(),
  };

  document.body.classList.add('terminal-pane-resizing');
  window.addEventListener('pointermove', handlePaneResizeMove, true);
  window.addEventListener('pointerup', stopPaneResize, true);
  window.addEventListener('pointercancel', stopPaneResize, true);
}

function handlePaneResizeMove(event: PointerEvent) {
  const interaction = resizeInteraction.value;
  if (!interaction) return;

  const { handle, rect } = interaction;
  if (handle.kind === 'master-main') {
    masterMainRatio.value = clamp(((event.clientX - rect.left) / rect.width) * 100, 24, 76);
    return;
  }

  if (handle.kind === 'grid' && handle.splitKey && handle.bounds) {
    const next = { ...gridSplitRatios.value };
    const bounds = handle.bounds;
    const ratio =
      handle.orientation === 'vertical'
        ? (((event.clientX - rect.left) / rect.width) * 100 - bounds.left) / bounds.width
        : (((event.clientY - rect.top) / rect.height) * 100 - bounds.top) / bounds.height;
    next[handle.splitKey] = clamp(ratio, 0.18, 0.82);
    gridSplitRatios.value = next;
    return;
  }

  if (handle.kind === 'dwindle' && typeof handle.splitIndex === 'number') {
    const next = [...dwindleSplitRatios.value];
    const bounds = handle.bounds;
    if (!bounds) return;
    const ratio =
      handle.orientation === 'vertical'
        ? (((event.clientX - rect.left) / rect.width) * 100 - bounds.left) / bounds.width
        : (((event.clientY - rect.top) / rect.height) * 100 - bounds.top) / bounds.height;
    next[handle.splitIndex] = clamp(ratio, 0.18, 0.82);
    dwindleSplitRatios.value = next;
    return;
  }

  if (!handle.stateKey || typeof handle.index !== 'number') return;
  const delta =
    handle.orientation === 'vertical'
      ? (event.clientX - interaction.startX) / rect.width
      : (event.clientY - interaction.startY) / rect.height;
  resizeAdjacentSizes(handle.stateKey, handle.index, interaction.startSizes, delta);
}

function stopPaneResize() {
  resizeInteraction.value = null;
  document.body.classList.remove('terminal-pane-resizing');
  window.removeEventListener('pointermove', handlePaneResizeMove, true);
  window.removeEventListener('pointerup', stopPaneResize, true);
  window.removeEventListener('pointercancel', stopPaneResize, true);
}

function resizeAdjacentSizes(stateKey: string, index: number, startSizes: number[], delta: number) {
  const next = [...startSizes];
  const pairTotal = next[index] + next[index + 1];
  const minSize = Math.min(0.12, pairTotal / 3);
  next[index] = clamp(next[index] + delta, minSize, pairTotal - minSize);
  next[index + 1] = pairTotal - next[index];
  updateLayoutSizes(stateKey, next);
}

function getResizeStateCount(stateKey: string) {
  if (stateKey === 'grid:columns') return gridColumnCount.value;
  if (stateKey === 'grid:rows') return gridRowCount.value;
  if (stateKey === 'master-stack:stack-rows') return masterStackCount.value;
  return visibleTerminalPanes.value.length;
}

async function resetTerminalLayoutSize() {
  stopPaneResize();
  layoutSizeState.value = {};
  masterMainRatio.value = 66;
  dwindleSplitRatios.value = [];
  gridSplitRatios.value = {};
  await nextTick();
  window.requestAnimationFrame(refitTerminalViewports);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

async function focusActiveTerminalViewport() {
  if (cardMode.value) expandedCardKey.value = focusedTerminalPaneKey.value;
  await nextTick();
  getActiveViewportRef()?.focus();
}

function findNext() {
  getActiveViewportRef()?.findNext(searchQuery.value);
}

function findPrevious() {
  getActiveViewportRef()?.findPrevious(searchQuery.value);
}

function resetSearchResults() {
  searchResultIndex.value = -1;
  searchResultCount.value = 0;
}

function handleSearchResults(value: { resultIndex: number; resultCount: number }) {
  searchResultIndex.value = value.resultIndex;
  searchResultCount.value = value.resultCount;
}

function updateSearchQuery(value: string) {
  searchQuery.value = value;
  if (!value.trim()) {
    resetSearchResults();
    getActiveViewportRef()?.clearSearchResults();
    return;
  }

  void nextTick(() => {
    getActiveViewportRef()?.findNext(value, true);
  });
}

async function openSearchPanel() {
  searchVisible.value = true;
  await nextTick();
  await searchPanelRef.value?.focusInput();
  if (searchQuery.value.trim()) {
    getActiveViewportRef()?.findNext(searchQuery.value, true);
  }
}

async function toggleSearchPanel() {
  if (searchVisible.value) {
    closeSearchPanel();
    return;
  }

  await openSearchPanel();
}

function closeSearchPanel() {
  searchVisible.value = false;
  resetSearchResults();
  getActiveViewportRef()?.clearSearchResults();
}

function handleTerminalPageKeydown(event: KeyboardEvent) {
  if (route.name !== 'Terminal' || cardOverview.value) {
    return;
  }

  if (event.defaultPrevented || event.isComposing) {
    return;
  }

  if (
    !event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    event.metaKey ||
    event.key.toLowerCase() !== 'f'
  ) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) {
    return;
  }

  void toggleSearchPanel();
}

async function detachActiveSession() {
  const activePane = activeTerminalPane.value;
  if (!activePane) return;
  if (activePane.kind === 'ssh-pending') return;
  if (activePane.kind === 'ssh') {
    await window.sshApi.detachToWindow(activePane.sessionId, activePane.title);
    return;
  }
  await terminalStore.detachToWindow(activePane.sessionId);
}

async function closeSession(sessionId: string) {
  await terminalStore.killSession(sessionId);
}

async function closePane(pane: TerminalPane) {
  if (pane.kind === 'ssh-pending') {
    clearSshProfileConnecting(pane.profileId);
    if (focusedTerminalPaneKey.value === pane.key) {
      focusedTerminalPaneKey.value = '';
    }
    return;
  }

  if (pane.kind === 'ssh') {
    await handleSshDisconnect(pane.sessionId);
    return;
  }

  await closeSession(pane.sessionId);
}

function handleRenameSession(sessionId: string, newLabel: string) {
  terminalStore.renameSession(sessionId, newLabel);
}

function openPortForwardPanelForSession(sessionId: string) {
  focusSshSession(sessionId, true);
  sshStore.togglePortForwardPanel(true);
}

async function updateRendererMode(nextMode: TerminalRendererMode) {
  await appConfigStore.updateConfig({
    features: {
      terminal: {
        rendererMode: nextMode,
      },
    },
  });
}

async function updateLayoutMode(nextMode: TerminalLayoutMode) {
  await appConfigStore.updateConfig({
    features: {
      terminal: {
        layoutMode: nextMode,
      },
    },
  });
}

async function handleRendererFallback(nextMode: Exclude<TerminalRendererMode, 'webgl'>) {
  if (rendererMode.value === 'webgl') {
    await updateRendererMode(nextMode);
  }
}

async function updateColorScheme(schemeId: string) {
  await appConfigStore.updateConfig({
    features: {
      terminal: {
        colorSchemeId: schemeId,
      },
    },
  });
}

function clearTerminal() {
  const activePane = activeTerminalPane.value;
  if (!activePane) return;
  if (activePane.kind === 'ssh-pending') return;
  if (activePane.kind === 'ssh') {
    sshStore.clearBuffer(activePane.sessionId);
  } else {
    terminalStore.clearLocalBuffer(activePane.sessionId);
  }
  getActiveViewportRef()?.clear();
}

async function openFileManagerForCurrentSsh() {
  const sshSession = activeSshSessionForPane.value;
  if (!sshSession) return;
  const sshProfile =
    activeSshProfile.value ??
    sshStore.profiles.find((profile) => profile.id === sshSession.profileId) ??
    null;
  if (!sshProfile) return;

  ftpStore.setPendingOpenRequest({
    requestId: crypto.randomUUID(),
    source: 'ssh',
    sshSessionId: sshSession.sessionId,
    sshProfileId: sshProfile.id,
    label: sshProfile.label,
    host: sshProfile.host,
    port: sshProfile.port,
    username: sshProfile.username,
    authType: sshProfile.authType,
    savePassword: sshProfile.savePassword,
    privateKeyPath: sshProfile.privateKeyPath,
    certificatePath: sshProfile.certificatePath,
    hostCaKeyPath: sshProfile.hostCaKeyPath,
    remotePath: sshStore.getSessionWorkingDirectory(sshSession.sessionId) || '/',
  });

  if (isDetachedWindow.value) {
    await window.workspaceWindowApi?.openDetached('ftp', { routeOverride: '/ftp' });
    return;
  }

  if (route.path !== '/ftp') {
    await router.push('/ftp');
  }
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isSshSessionClosedError(error: unknown) {
  return /SSH session ['"][^'"]+['"] not found|session ['"][^'"]+['"] not found|connection closed|broken pipe|connection reset/i.test(
    getErrorMessage(error)
  );
}

function extractSshSessionIdFromError(error: unknown) {
  const message = getErrorMessage(error);
  return (
    message.match(/SSH session ['"]([^'"]+)['"] not found/i)?.[1] ??
    message.match(/session ['"]([^'"]+)['"] not found/i)?.[1] ??
    activeSshSessionForPane.value?.sessionId ??
    ''
  );
}

function handleUnhandledSshRejection(event: PromiseRejectionEvent) {
  if (!isSshSessionClosedError(event.reason)) return;
  event.preventDefault();
  const sessionId = extractSshSessionIdFromError(event.reason);
  if (!sessionId) return;
  sshStore.markSessionUnavailable(sessionId, getErrorMessage(event.reason));
}

watch([cardMode, cardOverview], () => {
  stopPaneResize();
  cancelPanePointerDrag();
  if (cardOverview.value) {
    closeSearchPanel();
    sshStore.togglePortForwardPanel(false);
    saveLayoutDialogVisible.value = false;
  }
});

watch(
  [
    focusedTerminalPaneKey,
    paneOrder,
    layoutSizeState,
    masterMainRatio,
    dwindleSplitRatios,
    gridSplitRatios,
    sidebarCollapsed,
  ],
  scheduleTerminalWorkspaceWindowStatePersist,
  { deep: true }
);

watch(
  () => [
    route.path,
    route.query.openTerminalRequestId,
    route.query.openLocalCwd,
    route.query.openLocalProfileId,
    route.query.connectSshProfileId,
    route.query.cwd,
    route.query.openConnectionLayoutRequestId,
    route.query.openConnectionLayoutId,
  ],
  () => {
    void handleTerminalOpenRequestFromRoute();
  },
  { immediate: true }
);

onActivated(() => {
  void nextTick(() => {
    window.requestAnimationFrame(restoreTerminalViewports);
  });
  void handleTerminalOpenRequestFromRoute();
  void refreshTerminalWorkspaceSessions().catch((error) => {
    console.warn('[workspace-window] Failed to refresh terminal sessions on activation:', error);
  });
});

onMounted(() => {
  removeSshOutputListener = sshStore.onOutput(handleSshOutput);
  void window.workspaceWindowApi?.getContext().then((context) => {
    workspaceWindowContext.value = context;
  });
  void window.workspaceWindowApi?.getState().then((state) => {
    handleWorkspaceWindowStateChanged(state);
  });
  removeWorkspaceWindowStateListener = window.workspaceWindowApi?.onStateChanged((state) => {
    handleWorkspaceWindowStateChanged(state);
  });
  void loadTerminalWorkspaceWindowState();
  globalStore.setTopbarColor('');
  loadConnectionLayoutConfigs();
  window.addEventListener(CONNECTION_LAYOUTS_CHANGED_EVENT, loadConnectionLayoutConfigs);
  window.addEventListener('keydown', handleTerminalPageKeydown, true);
  window.addEventListener('unhandledrejection', handleUnhandledSshRejection);
  if (hasTerminalOpenRequest()) {
    void terminalStore
      .initialize()
      .then(() => refreshTerminalWorkspaceSessions())
      .catch((error) => {
        console.warn('[workspace-window] Failed to initialize terminal sessions:', error);
      });
  } else {
    void initializePage()
      .then(() => refreshTerminalWorkspaceSessions())
      .catch((error) => {
        console.warn('[workspace-window] Failed to initialize terminal page:', error);
      });
  }
  void sshStore
    .initialize()
    .then(() => refreshTerminalWorkspaceSessions())
    .catch((error) => {
      console.warn('[workspace-window] Failed to initialize SSH sessions:', error);
    });
});

onBeforeUnmount(() => {
  removeSshOutputListener?.();
  removeSshOutputListener = null;
  persistTerminalWorkspaceWindowState();
  window.clearTimeout(terminalWorkspaceWindowStateTimer);
  removeWorkspaceWindowStateListener?.();
  window.removeEventListener(CONNECTION_LAYOUTS_CHANGED_EVENT, loadConnectionLayoutConfigs);
  window.removeEventListener('keydown', handleTerminalPageKeydown, true);
  window.removeEventListener('unhandledrejection', handleUnhandledSshRejection);
  stopPaneResize();
  cancelPanePointerDrag();
});
</script>

<template>
  <MainPageLayout
    ref="terminalLayoutRef"
    page-class="terminal-page"
    layout-class="terminal-layout"
    sidebar-class="terminal-sidebar"
    sidebar-collapsed-class="terminal-sidebar--collapsed"
    main-class="terminal-main"
    :sidebar-collapsed="sidebarCollapsed"
    :sidebar-hidden="cardMode"
    :stage-class="[
      'terminal-stage',
      cardMode ? 'terminal-stage--cards' : `terminal-stage--${layoutMode}`,
      {
        'terminal-stage--single': !cardMode && visibleTerminalPanes.length === 1,
        'terminal-stage--empty': !cardMode && !terminalPanes.length,
      },
    ]"
  >
    <template #sidebar>
      <div class="terminal-sidebar__header">
        <UiIconButton
          class="terminal-sidebar__toggle"
          size="sm"
          variant="ghost"
          :aria-label="sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'"
          :title="sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'"
          @click="toggleSidebar"
        >
          <svg
            v-if="sidebarCollapsed"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            stroke="currentColor"
            stroke-width="2"
            fill="none"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <svg
            v-else
            viewBox="0 0 24 24"
            width="18"
            height="18"
            stroke="currentColor"
            stroke-width="2"
            fill="none"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect x="4" y="4" width="16" height="16" rx="2" />
            <path d="M9 4v16" />
            <path d="m15 9-3 3 3 3" />
          </svg>
        </UiIconButton>
        <!-- Tab switcher (only visible when sidebar is expanded) -->
        <div v-show="!sidebarCollapsed" class="sidebar-tabs">
          <UiButton
            class="sidebar-tab"
            size="sm"
            variant="ghost"
            type="button"
            :active="sidebarTab === 'config'"
            :class="{ 'sidebar-tab--active': sidebarTab === 'config' }"
            id="sidebar-tab-config"
            @click="activateSidebarTab()"
          >
            <svg
              viewBox="0 0 24 24"
              width="13"
              height="13"
              stroke="currentColor"
              stroke-width="2"
              fill="none"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 15.5A3.5 3.5 0 1 0 12 8a3.5 3.5 0 0 0 0 7.5Z" />
              <path
                d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.04.04a2 2 0 1 1-2.83 2.83l-.04-.04A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6l-.06.06a2 2 0 1 1-3.88 0L10 20a1.7 1.7 0 0 0-1-.6 1.7 1.7 0 0 0-1.88.34l-.04.04a2 2 0 1 1-2.83-2.83l.04-.04A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1l-.06-.06a2 2 0 1 1 0-3.88L4 10a1.7 1.7 0 0 0 .6-1 1.7 1.7 0 0 0-.34-1.88l-.04-.04a2 2 0 1 1 2.83-2.83l.04.04A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6l.06-.06a2 2 0 1 1 3.88 0L14 4a1.7 1.7 0 0 0 1 .6 1.7 1.7 0 0 0 1.88-.34l.04-.04a2 2 0 1 1 2.83 2.83l-.04.04A1.7 1.7 0 0 0 19.4 9c.19.35.4.69.6 1l.06.06a2 2 0 1 1 0 3.88L20 14a1.7 1.7 0 0 0-.6 1Z"
              />
            </svg>
            配置
          </UiButton>
        </div>
      </div>

      <div class="terminal-sidebar__tab-panels">
        <!-- Config tab -->
        <div class="terminal-sidebar__panel terminal-sidebar__panel--config">
          <template v-if="sidebarCollapsed">
            <div class="terminal-sidebar__collapsed-rail">
              <UiIconButton
                v-for="profile in terminalStore.profiles"
                :key="profile.id"
                class="terminal-sidebar__collapsed-action"
                size="sm"
                variant="ghost"
                :title="`双击新建本地终端：${profile.label}`"
                @dblclick="createSession(profile.id)"
                @contextmenu="openLocalProfileContextMenu(profile, $event)"
              >
                <TerminalProfileIcon
                  :profile-id="profile.id"
                  :command="profile.command"
                  :label="profile.label"
                  :icon="profile.icon"
                  :size="18"
                />
              </UiIconButton>
              <div class="terminal-sidebar__collapsed-divider" />
              <UiIconButton
                v-for="profile in sshStore.profiles"
                :key="profile.id"
                class="terminal-sidebar__collapsed-action terminal-sidebar__collapsed-action--ssh"
                size="sm"
                variant="ghost"
                :class="{
                  'terminal-sidebar__collapsed-action--connecting': isSshProfileConnecting(
                    profile.id
                  ),
                }"
                :title="
                  isSshProfileConnecting(profile.id)
                    ? `正在连接 SSH：${profile.label}`
                    : `连接 SSH：${profile.label}`
                "
                :disabled="isSshProfileConnecting(profile.id)"
                @click="handleSshConnect(profile)"
                @contextmenu.prevent="
                  openSshProfileContextMenu({ profile, x: $event.clientX, y: $event.clientY })
                "
              >
                <span
                  v-if="profile.color"
                  class="terminal-sidebar__collapsed-color"
                  :style="{ background: profile.color }"
                />
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  stroke="currentColor"
                  stroke-width="2"
                  fill="none"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <polyline points="4 17 10 11 4 5" />
                  <line x1="12" y1="19" x2="20" y2="19" />
                </svg>
              </UiIconButton>
              <div class="terminal-sidebar__collapsed-divider" />
              <UiIconButton
                class="terminal-sidebar__collapsed-action terminal-sidebar__collapsed-action--muted"
                size="sm"
                variant="ghost"
                title="新建 SSH 配置"
                @click="openSshProfileDialog(null)"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  stroke="currentColor"
                  stroke-width="2"
                  fill="none"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </svg>
              </UiIconButton>
            </div>
          </template>
          <template v-else>
            <UiScrollbar class="terminal-sidebar__expanded-scroll" :x="false" :size="6">
              <div class="terminal-sidebar__expanded-content">
                <div class="terminal-sidebar__sessions terminal-sidebar__config-list">
                  <div class="terminal-sidebar__section-header">
                    <span class="terminal-sidebar__section-label">本地终端配置</span>
                    <UiIconButton
                      class="terminal-sidebar__section-action"
                      size="sm"
                      variant="ghost"
                      title="新建本地终端配置"
                      aria-label="新建本地终端配置"
                      @click="openLocalProfileDialog()"
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M12 3v18M3 12h18" />
                      </svg>
                    </UiIconButton>
                    <UiIconButton
                      class="terminal-sidebar__section-toggle"
                      size="sm"
                      variant="ghost"
                      :title="localProfilesExpanded ? '收起本地终端配置' : '展开本地终端配置'"
                      :aria-label="localProfilesExpanded ? '收起本地终端配置' : '展开本地终端配置'"
                      :aria-expanded="localProfilesExpanded"
                      @click="localProfilesExpanded = !localProfilesExpanded"
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="m9 18 6-6-6-6" />
                      </svg>
                    </UiIconButton>
                  </div>
                  <div
                    class="terminal-sidebar__config-list-body"
                    :class="{
                      'terminal-sidebar__config-list-body--collapsed': !localProfilesExpanded,
                    }"
                    :aria-hidden="!localProfilesExpanded"
                  >
                    <div
                      class="terminal-sidebar__config-list-inner"
                      :inert="!localProfilesExpanded"
                    >
                      <UiButton
                        v-for="profile in terminalStore.profiles"
                        :key="profile.id"
                        class="terminal-profile-item"
                        size="sm"
                        variant="ghost"
                        type="button"
                        @dblclick="createSession(profile.id)"
                        @contextmenu="openLocalProfileContextMenu(profile, $event)"
                      >
                        <template #prefix>
                          <TerminalProfileIcon
                            class="terminal-profile-item__icon"
                            :profile-id="profile.id"
                            :command="profile.command"
                            :label="profile.label"
                            :icon="profile.icon"
                            :size="16"
                          />
                        </template>
                        <span class="terminal-profile-item__text">
                          <span class="terminal-profile-item__label">{{ profile.label }}</span>
                          <span class="terminal-profile-item__command">{{
                            profile.command || profile.id
                          }}</span>
                        </span>
                        <template #suffix>
                          <svg
                            class="terminal-profile-item__launch"
                            viewBox="0 0 24 24"
                            width="14"
                            height="14"
                            stroke="currentColor"
                            stroke-width="2"
                            fill="none"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          >
                            <path d="M5 12h14" />
                            <path d="m13 6 6 6-6 6" />
                          </svg>
                        </template>
                      </UiButton>
                      <div class="terminal-sidebar__divider" />
                    </div>
                  </div>
                </div>
                <SshSidebarTab
                  class="terminal-sidebar__ssh-configs"
                  :show-active-sessions="false"
                  :profile-section-label="'SSH 配置'"
                  :connecting-profile-ids="sshConnectingProfileIds"
                  @profile-context-menu="openSshProfileContextMenu"
                  @create-profile-in-group="openSshProfileDialog(null, $event)"
                  @open-key-manager="sshKeyManagerVisible = true"
                  @connect="handleSshConnect"
                  @focus-session="handleSshFocusSession"
                  @disconnect="handleSshDisconnect"
                />
              </div>
            </UiScrollbar>
          </template>
        </div>
      </div>
    </template>

    <template #main-before>
      <TerminalToolbar
        :active-session="activeToolbarSession"
        :view-mode="viewMode"
        :overview="cardOverview"
        :renderer-mode="rendererMode"
        :layout-mode="layoutMode"
        :color-scheme-id="colorSchemeId"
        :connection-layouts="connectionLayoutConfigs"
        :ssh-mode="isSshMode"
        :port-forward-open="sshStore.portForwardPanelOpen"
        :can-detach="!!activeTerminalPane && activeTerminalPane.kind !== 'ssh-pending'"
        :title-editable="activeTerminalPane?.kind === 'local'"
        @search="toggleSearchPanel"
        @clear="clearTerminal"
        @back="cardBoard.collapse"
        @close="activeTerminalPane && closePane(activeTerminalPane)"
        @update:viewMode="cardBoard.changeMode"
        @detach="detachActiveSession"
        @rename="handleRenameSession"
        @update:rendererMode="updateRendererMode"
        @update:layoutMode="updateLayoutMode"
        @save-connection-layout="openSaveTerminalLayoutDialog"
        @open-connection-layout="openTerminalConnectionLayout"
        @delete-connection-layout="deleteTerminalConnectionLayout"
        @reset-layout-size="resetTerminalLayoutSize"
        @update:colorSchemeId="updateColorScheme"
        @port-forward="sshStore.togglePortForwardPanel()"
        @open-file-manager="openFileManagerForCurrentSsh"
      >
        <template #overview>
          <div class="terminal-card-tools">
            <h1>终端</h1>
            <UiButton
              size="sm"
              variant="ghost"
              title="新建本地终端配置"
              @click="openLocalProfileDialog()"
            >
              <template #prefix><AddIcon /></template>
              本地配置
            </UiButton>
            <UiButton
              size="sm"
              variant="ghost"
              title="新建 SSH 配置"
              @click="openSshProfileDialog(null)"
            >
              <template #prefix><AddIcon /></template>
              SSH 配置
            </UiButton>
            <UiIconButton
              size="sm"
              title="SSH 密钥管理"
              aria-label="SSH 密钥管理"
              @click="sshKeyManagerVisible = true"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 12a6 6 0 1 0-3-3l-8 8v4h4v-3h3v-3z" />
                <circle cx="16" cy="7" r="1" />
              </svg>
            </UiIconButton>
            <UiIconButton
              size="sm"
              title="回到原点"
              aria-label="回到原点"
              @click="cardBoard.recenter"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="7" />
                <path d="M12 2v5m0 10v5M2 12h5m10 0h5" />
              </svg>
            </UiIconButton>
            <UiIconButton
              size="sm"
              title="定位卡片"
              aria-label="定位卡片"
              :disabled="!launchers.length && !terminalPanes.length"
              @click="locateCard"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0Z" />
                <circle cx="12" cy="10" r="2.5" />
              </svg>
            </UiIconButton>
            <UiIconButton
              v-if="customCards"
              size="sm"
              title="恢复默认卡片布局"
              aria-label="恢复默认卡片布局"
              @click="cardBoard.reset"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 4v6h6M4 10a8 8 0 1 1 1 7" />
              </svg>
            </UiIconButton>
          </div>
        </template>
      </TerminalToolbar>

      <Transition name="ui-panel-pop">
        <TerminalSearchPanel
          v-if="searchVisible"
          ref="searchPanelRef"
          :query="searchQuery"
          :result-index="searchResultIndex"
          :result-count="searchResultCount"
          @update:query="updateSearchQuery"
          @next="findNext"
          @previous="findPrevious"
          @close="closeSearchPanel"
        />
      </Transition>
    </template>

    <template #stage>
      <div
        v-if="!cardMode && layoutMode === 'tabbed' && terminalPanes.length > 1"
        class="terminal-pane-tabs"
      >
        <UiButton
          v-for="pane in orderedTerminalPanes"
          :key="pane.key"
          class="terminal-pane-tab"
          size="sm"
          variant="ghost"
          type="button"
          :active="pane.key === activeTerminalPane?.key"
          :data-terminal-pane-key="pane.key"
          :class="{
            'terminal-pane-tab--active': pane.key === activeTerminalPane?.key,
            'terminal-pane-tab--drop-target': pane.key === dropTargetPaneKey,
            'terminal-pane-tab--drag-placeholder': pane.key === draggingPaneKey,
          }"
          @pointerdown="startPanePointerDrag($event, pane, true)"
        >
          <span class="terminal-pane-tab__kind">{{ pane.kind === 'local' ? '本地' : 'SSH' }}</span>
          <span class="terminal-pane-tab__title">{{ pane.title }}</span>
          <span
            class="terminal-pane-tab__close"
            role="button"
            tabindex="-1"
            title="关闭终端"
            aria-label="关闭终端"
            @pointerdown.stop
            @click.stop="closePane(pane)"
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
            </svg>
          </span>
        </UiButton>
      </div>

      <div
        ref="cardCanvas"
        class="terminal-canvas"
        :class="{
          'terminal-canvas--board': cardOverview,
          'terminal-canvas--panning': panningCards,
          'terminal-canvas--editing': editingCard,
        }"
        :role="cardMode ? 'group' : undefined"
        :aria-label="cardOverview ? '终端卡片画布' : undefined"
        v-on="cardEvents"
      >
        <div ref="cardWorld" class="terminal-pane-workspace" :style="terminalPaneWorkspaceStyle">
          <div
            v-for="item in terminalPaneLayoutItems"
            :key="item.pane.key"
            class="terminal-pane"
            :data-terminal-pane-key="item.pane.key"
            :inert="expandedCardKey && item.pane.key !== expandedCardKey ? true : undefined"
            :class="{
              'terminal-card': cardMode,
              'terminal-card--expanded': item.pane.key === expandedCardKey,
              'terminal-card--editing': item.pane.key === editingCard,
              'terminal-pane--active': item.pane.key === activeTerminalPane?.key,
              'terminal-pane--ssh': item.pane.kind === 'ssh',
              'terminal-pane--pending': item.pane.kind === 'ssh-pending',
              'terminal-pane--drag-placeholder': item.pane.key === draggingPaneKey,
              'terminal-pane--drop-target': item.pane.key === dropTargetPaneKey,
            }"
            :style="item.style"
            @pointerdown.capture="!cardMode && focusPane(item.pane, false)"
          >
            <TerminalCardCover
              v-if="cardOverview"
              session
              :card-key="item.pane.key"
              :title="item.pane.title"
              :subtitle="item.pane.subtitle"
              :ssh="item.pane.kind !== 'local'"
              :status="item.pane.status"
              @open="focusPane(item.pane)"
              @close="closePane(item.pane)"
              @press="cardBoard.press"
              @keydown="cardBoard.keydown"
              @reveal="cardBoard.reveal"
            />
            <div
              v-else-if="!cardMode"
              class="terminal-pane__header"
              title="拖动以调整终端位置"
              @pointerdown="startPanePointerDrag($event, item.pane)"
            >
              <span class="terminal-pane__kind">{{
                item.pane.kind === 'local' ? '本地' : 'SSH'
              }}</span>
              <span class="terminal-pane__title">{{ item.pane.title }}</span>
              <span class="terminal-pane__status">{{
                item.pane.key === draggingPaneKey ? '占位' : item.pane.status
              }}</span>
              <UiIconButton
                class="terminal-pane__close"
                size="sm"
                variant="ghost"
                title="关闭终端"
                aria-label="关闭终端"
                @click.stop="closePane(item.pane)"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="13"
                  height="13"
                  stroke="currentColor"
                  stroke-width="2.2"
                  fill="none"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </UiIconButton>
            </div>
            <div v-if="item.pane.kind === 'ssh-pending'" class="terminal-pane__connecting">
              <span class="terminal-pane__connecting-spinner" aria-hidden="true" />
              <div class="terminal-pane__connecting-text">
                <strong>正在连接 {{ item.pane.title }}</strong>
                <span>{{ item.pane.subtitle }}</span>
              </div>
            </div>
            <TerminalViewport
              v-else
              :key="`${item.pane.key}:${rendererMode}:${enableBell}:${enableSixel}:${paneHasCustomBg(item.pane)}`"
              :ref="(instance) => setViewportRef(item.pane.key, instance)"
              :session-id="item.pane.sessionId"
              :claim-session-start="
                item.pane.kind === 'local' ? terminalStore.claimSessionStart : undefined
              "
              :resize-delay="cardMode ? 64 : 0"
              :buffer="item.pane.buffer"
              :renderer-mode="rendererMode"
              :enable-bell="enableBell"
              :enable-sixel="enableSixel"
              :color-scheme-id="colorSchemeId"
              :surface-mode="appConfigStore.config.appearance.surfaceMode"
              :bg-type="resolvePaneBackground(item.pane).type"
              :bg-color="resolvePaneBackground(item.pane).color"
              :bg-image="resolvePaneBackground(item.pane).image"
              :bg-video="resolvePaneBackground(item.pane).video"
              :bg-style="resolvePaneBackground(item.pane).style"
              :font-family="resolvePaneAppearance(item.pane).fontFamily"
              :font-size="resolvePaneAppearance(item.pane).fontSize"
              :font-weight="resolvePaneAppearance(item.pane).fontWeight"
              :enable-path-links="item.pane.kind === 'local'"
              :working-directory="terminalPaneWorkingDirectory(item.pane)"
              :copy-shortcut="appConfigStore.config.shortcuts.internal.terminalCopy"
              :paste-shortcut="appConfigStore.config.shortcuts.internal.terminalPaste"
              :auto-focus="item.pane.key === activeTerminalPane?.key"
              :streaming-output="item.pane.kind === 'ssh'"
              :write-handler="
                item.pane.kind === 'ssh'
                  ? (data: string) => sshStore.write(item.pane.sessionId, data)
                  : undefined
              "
              :resize-handler="
                item.pane.kind === 'ssh'
                  ? (cols: number, rows: number) =>
                      sshStore.resizeSession({ sessionId: item.pane.sessionId, cols, rows })
                  : undefined
              "
              :output-paused-handler="
                item.pane.kind === 'ssh'
                  ? (paused: boolean) => sshStore.setOutputPaused(item.pane.sessionId, paused)
                  : undefined
              "
              @pointerdown="onCardViewportPointerDown($event, item.pane)"
              @focusin="cardOverview && focusPane(item.pane, false)"
              @wheel="cardOverview && $event.stopPropagation()"
              @renderer-fallback="handleRendererFallback"
              @ready="handleViewportReady(item.pane.key)"
              @search-results="
                item.pane.key === activeTerminalPane?.key ? handleSearchResults($event) : undefined
              "
            />
          </div>
          <template v-if="cardOverview">
            <div
              v-for="item in launchers"
              :key="item.key"
              class="terminal-card terminal-card--profile"
              :class="{ 'terminal-card--editing': item.key === editingCard }"
              :style="cardBoard.styleFor(item.key)"
            >
              <TerminalCardCover
                :card-key="item.key"
                :title="item.profile.label"
                :subtitle="item.subtitle"
                :ssh="item.kind === 'ssh'"
                :group="item.kind === 'ssh' ? item.group : undefined"
                :color="item.kind === 'ssh' ? item.profile.color : undefined"
                :local-profile="item.kind === 'local' ? item.profile : undefined"
                :status="
                  item.kind === 'ssh' && isSshProfileConnecting(item.profile.id)
                    ? 'connecting'
                    : undefined
                "
                @open="
                  item.kind === 'local'
                    ? createSession(item.profile.id, false, 'card')
                    : handleSshConnect(item.profile, 'card')
                "
                @menu="
                  item.kind === 'local'
                    ? openLocalProfileContextMenu(item.profile, $event)
                    : openSshProfileContextMenu({
                        profile: item.profile,
                        x: $event.clientX,
                        y: $event.clientY,
                      })
                "
                @press="cardBoard.press"
                @keydown="cardBoard.keydown"
                @reveal="cardBoard.reveal"
              />
            </div>
          </template>
          <UiIconButton
            v-for="handle in terminalPaneResizeHandles"
            :key="handle.id"
            class="terminal-pane-resizer"
            size="sm"
            variant="ghost"
            :class="`terminal-pane-resizer--${handle.orientation}`"
            :style="handle.style"
            title="调整终端区域大小"
            @pointerdown="startPaneResize($event, handle)"
          />
          <div
            v-if="paneDragPreview.visible"
            class="terminal-pane-drag-preview"
            :style="{
              left: `${paneDragPreview.left}px`,
              top: `${paneDragPreview.top}px`,
            }"
          >
            <span class="terminal-pane-drag-preview__kind">{{
              paneDragPreview.kind === 'local' ? '本地' : 'SSH'
            }}</span>
            <span class="terminal-pane-drag-preview__title">{{ paneDragPreview.title }}</span>
          </div>
        </div>
      </div>

      <!-- Port forward floating panel (SSH mode only, main window) -->
      <Transition name="ui-pop">
        <div
          v-if="
            !cardOverview && isSshMode && sshStore.portForwardPanelOpen && activeSshSessionForPane
          "
          class="terminal-port-forward-overlay"
          @click.self="sshStore.togglePortForwardPanel(false)"
        >
          <PortForwardPanel
            :session-id="activeSshSessionForPane.sessionId"
            :profile-id="activeSshSessionForPane.profileId"
            @close="sshStore.togglePortForwardPanel(false)"
            @add-forward="openPortForwardDialog(null)"
            @edit-forward="openPortForwardDialog($event)"
          />
        </div>
      </Transition>
    </template>

    <template #main-after>
      <div
        v-if="!cardMode && !terminalPanes.length"
        class="terminal-empty ui-glass-surface ui-glass-surface--strong"
      >
        <div class="terminal-empty__title">
          {{ isAnySshProfileConnecting ? '正在连接 SSH' : '没有活跃连接' }}
        </div>
        <div v-if="sshConnectError" class="terminal-empty__error">
          {{ sshConnectError }}
        </div>
        <div class="terminal-empty__desc">
          {{
            isAnySshProfileConnecting
              ? '正在建立连接，请稍候。'
              : '从左侧配置列表点击本地终端或 SSH 配置来创建连接。'
          }}
        </div>
        <div class="terminal-empty__actions">
          <UiButton variant="primary" size="sm" @click="activateSidebarTab()">查看配置</UiButton>
          <UiButton
            v-if="sshLastFailedProfile"
            variant="secondary"
            size="sm"
            :disabled="isSshProfileConnecting(sshLastFailedProfile.id)"
            @click="handleSshConnect(sshLastFailedProfile)"
          >
            重新连接
          </UiButton>
        </div>
      </div>

      <div class="terminal-statusbar">
        <div class="terminal-statusbar__left">
          <span v-if="cardOverview" class="terminal-card-hint">
            点击终端直接输入，点击标题栏展开。拖动标题栏移动，拖动边缘调整大小，拖动空白处平移。
          </span>
          <span v-else-if="isSshMode && activeSshSessionForPane" class="statusbar-ssh-indicator">
            <span class="ssh-dot ssh-dot--connected" />
            SSH: {{ activeSshSessionForPane.username }}@{{ activeSshSessionForPane.host }}
          </span>
        </div>
        <div class="terminal-statusbar__right">
          <div v-if="forwardedPortSummaries.length > 0" class="statusbar-forward-list">
            <span class="statusbar-forward-list__label">转发</span>
            <UiButton
              v-for="port in forwardedPortSummaries"
              :key="`${port.sessionId}:${port.forwardId}`"
              class="statusbar-forward-chip"
              size="sm"
              variant="ghost"
              type="button"
              :title="`${port.profileLabel} · ${port.label} · ${port.address}`"
              @click="openPortForwardPanelForSession(port.sessionId)"
            >
              <span class="statusbar-forward-chip__type">{{
                port.forwardType.slice(0, 1).toUpperCase()
              }}</span>
              <span class="statusbar-forward-chip__port">{{ port.port }}</span>
            </UiButton>
          </div>
          <span v-if="cardOverview">{{ terminalPanes.length }} 个会话</span>
          <span v-else>{{ activeTerminalPane?.kind === 'local' ? '本地' : 'SSH' }}</span>
        </div>
      </div>
    </template>

    <template #overlays>
      <UiDialog
        v-if="!cardMode"
        v-model="saveLayoutDialogVisible"
        width="420"
        max-width="calc(100vw - 48px)"
      >
        <template #header>
          <div class="terminal-layout-dialog__header">保存连接布局</div>
        </template>
        <div class="terminal-layout-dialog__body">
          <UiInput
            v-model="saveLayoutName"
            placeholder="输入布局名称"
            @keydown.enter="saveCurrentTerminalConnectionLayout"
          />
        </div>
        <template #footer>
          <div class="terminal-layout-dialog__footer">
            <UiButton size="sm" variant="ghost" @click="saveLayoutDialogVisible = false"
              >取消</UiButton
            >
            <UiButton size="sm" variant="primary" @click="saveCurrentTerminalConnectionLayout"
              >保存</UiButton
            >
          </div>
        </template>
      </UiDialog>

      <!-- Terminal profile editor (local and SSH share one entry point) -->
      <template>
        <TerminalProfileDialog
          :visible="sshProfileDialogVisible"
          :kind="profileDialogKind"
          :local-profile="localProfileDialogTarget"
          :ssh-profile="sshProfileDialogTarget"
          :initial-group-id="sshProfileDialogGroupId"
          @close="sshProfileDialogVisible = false"
          @saved="handleSshProfileSaved"
          @deleted="sshProfileDialogVisible = false"
        />

        <SshKeyManagerDialog
          :visible="sshKeyManagerVisible"
          @close="sshKeyManagerVisible = false"
        />

        <SshFingerprintDialog
          :visible="sshFingerprintVisible"
          :host="sshFingerprintInfo.host"
          :port="sshFingerprintInfo.port"
          :algorithm="sshFingerprintInfo.algorithm"
          :fingerprint="sshFingerprintInfo.fingerprint"
          @trusted="handleSshFingerprintTrusted"
          @rejected="handleSshFingerprintRejected"
        />

        <!-- SSH Password Prompt Dialog -->
        <UiPopupSurface
          :model-value="sshPasswordPromptVisible"
          variant="dialog"
          width="340px"
          max-width="calc(100vw - 48px)"
          z-index="var(--ui-z-secure-modal)"
          aria-label="输入 SSH 密码"
          @close="handleSshPasswordCancel"
        >
          <div class="ssh-pwd-dialog">
            <div class="ssh-pwd-dialog__header">
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                stroke="currentColor"
                stroke-width="2"
                fill="none"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <span>输入 SSH 密码</span>
            </div>
            <p class="ssh-pwd-dialog__sub">{{ sshPasswordPromptLabel }}</p>
            <UiInput
              id="ssh-password-input"
              v-model="sshPasswordPromptValue"
              type="password"
              class="ssh-pwd-dialog__input"
              size="md"
              placeholder="请输入密码..."
              autofocus
              @keydown.enter="handleSshPasswordConfirm"
              @keydown.esc="handleSshPasswordCancel"
            />
            <div class="ssh-pwd-dialog__actions">
              <UiButton
                class="ssh-pwd-btn ssh-pwd-btn--cancel"
                size="sm"
                variant="ghost"
                type="button"
                @click="handleSshPasswordCancel"
                >取消</UiButton
              >
              <UiButton
                class="ssh-pwd-btn ssh-pwd-btn--confirm"
                size="sm"
                variant="primary"
                type="button"
                @click="handleSshPasswordConfirm"
                >连接</UiButton
              >
            </div>
          </div>
        </UiPopupSurface>

        <!-- Port Forward Dialog -->
        <PortForwardDialog
          :visible="pfDialogVisible"
          :profile-id="activeSshSessionForPane?.profileId ?? ''"
          :forward="pfDialogTarget"
          @close="pfDialogVisible = false"
          @saved="pfDialogVisible = false"
        />
      </template>
    </template>
  </MainPageLayout>
</template>

<style lang="scss">
/* Stencil icon buttons expose their native button through the public base part. */
.terminal-layout gt-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}

.terminal-layout gt-icon-button::part(base) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 0;
}
.terminal-page {
  display: flex;
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  overflow: hidden;
  background: var(--ui-surface-bg-muted);
}

.terminal-layout {
  display: flex;
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.terminal-layout-dialog__header {
  padding: 14px 16px;
  font-size: var(--ui-font-size-md);
  font-weight: 700;
  color: var(--ui-text-primary);
}

.terminal-layout-dialog__body {
  padding: 16px;
}

.terminal-layout-dialog__footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
}

/* Sidebar Styles */
.terminal-sidebar {
  display: flex;
  flex-direction: column;
  width: var(--ui-page-sidebar-width);
  flex-shrink: 0;
  border-right: 1px solid var(--ui-border-subtle);
  background: var(--ui-surface-panel);
  transition:
    width 0.38s cubic-bezier(0.22, 1, 0.36, 1),
    min-width 0.38s cubic-bezier(0.22, 1, 0.36, 1),
    flex-basis 0.38s cubic-bezier(0.22, 1, 0.36, 1);
  overflow: hidden;

  &--collapsed {
    width: var(--ui-page-sidebar-collapsed-width);
  }
}

.terminal-sidebar__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 12px;
  border-bottom: 1px solid var(--ui-border-subtle);
  gap: 8px;
}

.terminal-sidebar--collapsed .terminal-sidebar__header {
  justify-content: center;
  padding: 10px 0;
}

.terminal-sidebar__toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text-muted);
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease,
    color 0.18s ease;
  transform: none;

  &::part(base) {
    width: 100%;
    height: 100%;
    min-height: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
  }

  &:hover:not(:disabled) {
    border-color: var(--ui-border-subtle);
    background: var(--ui-button-ghost-hover-bg);
    color: var(--ui-text-primary);
    transform: none;
  }

  svg {
    fill: none;
    stroke: currentColor;
  }
}

// ── Sidebar tab switcher ───────────────────────────────────────

.sidebar-tabs {
  display: flex;
  flex: 1;
  gap: 2px;
  background: var(--ui-surface-overlay);
  border: 1px solid var(--ui-border-subtle);
  border-radius: 7px;
  padding: 3px;
}

.sidebar-tab {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 32px;
  padding: 8px 12px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  transition: all 0.18s;
  white-space: nowrap;
  box-shadow: none;
  transform: none;

  &:hover:not(.sidebar-tab--active, :disabled) {
    color: var(--ui-text-secondary);
    transform: none;
  }

  &::part(label) {
    gap: 4px;
  }
}

.sidebar-tab--active {
  background: var(--ui-surface-panel);
  color: var(--ui-text-primary);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
}

.sidebar-tab__badge {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--primary-color);
  color: #fff;
  font-size: 9px;
  font-weight: 800;
}

// ── Status bar SSH indicator ──────────────────────────────────

.statusbar-ssh-indicator {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--ui-font-size-xs);
  font-family: var(--ui-font-family-mono);
  color: #22c55e;
}

.ssh-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;

  &--connected {
    background: #22c55e;
    box-shadow: 0 0 5px rgba(34, 197, 94, 0.5);
  }
}

.terminal-sidebar__tab-panels {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.terminal-sidebar__panel {
  position: absolute;
  inset: 0;
  width: 100%;
  min-width: 0;
  transition: transform var(--ui-motion-duration-base) var(--ui-motion-ease-emphasized);
  will-change: transform;
}

.terminal-sidebar__panel--config {
  transform: translateX(0);
  display: flex;
  flex-direction: column;
}

.terminal-sidebar__sessions {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow-y: auto;
  padding: 8px 10px;
  gap: 2px;
  animation: terminal-sidebar-content-in 0.32s cubic-bezier(0.22, 1, 0.36, 1);

  [data-gt-tooltip-trigger] {
    width: 100%;
  }
}

.terminal-sidebar__expanded-scroll {
  flex: 1;
  min-height: 0;
}

.terminal-sidebar__expanded-content {
  display: flex;
  min-height: 100%;
  flex-direction: column;
  animation: terminal-sidebar-content-in 0.32s cubic-bezier(0.22, 1, 0.36, 1);
}

.terminal-sidebar__config-list {
  flex: 0 0 auto;
  overflow: visible;
  padding-bottom: 0;
}

.terminal-sidebar__ssh-configs {
  min-height: 0;
  overflow: visible;
}

.terminal-sidebar__section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.terminal-sidebar__section-toggle {
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  color: var(--ui-text-muted);

  &::part(base) {
    width: 100%;
    height: 100%;
    min-height: 0;
    padding: 0;
  }

  svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 2;
    transition: transform 0.2s ease;
  }

  &[aria-expanded='true'] svg {
    transform: rotate(90deg);
  }
}

.terminal-sidebar__config-list-body {
  display: grid;
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
    grid-template-rows 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.18s ease;

  &--collapsed {
    grid-template-rows: 0fr;
    opacity: 0;
  }
}

.terminal-sidebar__config-list-inner {
  display: flex;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
}

.terminal-sidebar__section-label {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ui-text-muted);
  padding: 4px 8px 6px;
}

.terminal-sidebar__divider {
  height: 1px;
  margin: 6px 0 2px;
  background: var(--ui-border-subtle);
}

.terminal-profile-item {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  width: 100%;
  min-width: 0;
  // gt-button[size=sm] 会锁定高度，两行 label/command 会被压扁
  height: auto;
  min-height: 40px;
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: var(--ui-radius-md);
  background: transparent;
  color: var(--ui-text-secondary);
  text-align: left;
  transition: all 0.18s ease;
  box-shadow: none;
  transform: none;

  &::part(base) {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 10px;
    width: 100%;
    min-width: 0;
    height: 100%;
    min-height: inherit;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
  }

  &:hover:not(:disabled) {
    border-color: var(--ui-border-accent-soft);
    background: var(--ui-button-ghost-hover-bg);
    color: var(--ui-text-primary);
    transform: none;

    .terminal-profile-item__launch {
      opacity: 1;
      transform: translateX(0);
    }
  }

  &::part(label) {
    display: inline-flex;
    align-items: center;
    flex: 1 1 auto;
    justify-content: flex-start;
    gap: 8px;
    min-width: 0;
    width: 100%;
  }

  svg {
    fill: none;
    stroke: currentColor;
  }
}

.terminal-profile-item__icon {
  flex-shrink: 0;
}

.terminal-profile-item__text {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  gap: 1px;
  min-width: 0;
  line-height: 1.3;
}

.terminal-profile-item__label,
.terminal-profile-item__command {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-profile-item__label {
  color: var(--ui-text-primary);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
}

.terminal-profile-item__command {
  color: var(--ui-text-muted);
  font-family: var(--ui-font-family-mono);
  font-size: 11px;
  line-height: 1.35;
}

.terminal-profile-item__launch {
  margin-left: auto;
  color: var(--ui-text-subtle);
  flex-shrink: 0;
  opacity: 0;
  transform: translateX(-3px);
  transition: all 0.16s ease;
}

.terminal-sidebar--collapsed .terminal-sidebar__sessions {
  align-items: center;
  padding: 12px 0;
}

.terminal-sidebar--collapsed .terminal-sidebar__sessions [data-gt-tooltip-trigger] {
  justify-content: center;
}

.terminal-sidebar__collapsed-rail {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 12px 6px;
  box-sizing: border-box;
  scrollbar-width: none;
  animation: terminal-sidebar-rail-in 0.3s cubic-bezier(0.22, 1, 0.36, 1);

  &::-webkit-scrollbar {
    width: 0;
    height: 0;
  }
}

@keyframes terminal-sidebar-content-in {
  from {
    opacity: 0;
    transform: translateX(-8px);
  }

  to {
    opacity: 1;
    transform: translateX(0);
  }
}

@keyframes terminal-sidebar-rail-in {
  from {
    opacity: 0;
    transform: translateX(6px);
  }

  to {
    opacity: 1;
    transform: translateX(0);
  }
}

@container style(--gt-motion-preference: reduce) {
  .terminal-sidebar,
  .terminal-sidebar__panel,
  .terminal-sidebar__sessions,
  .terminal-sidebar__expanded-content,
  .terminal-sidebar__collapsed-rail {
    animation: none;
    transition: none;
  }
}

.terminal-sidebar__collapsed-action {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  min-width: 36px;
  min-height: 36px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--ui-radius-md);
  background: transparent;
  color: var(--ui-text-secondary);
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
  box-shadow: none;

  &:hover:not(:disabled) {
    border-color: var(--ui-border-accent-soft);
    background: var(--ui-button-ghost-hover-bg);
    color: var(--ui-text-primary);
    transform: translateY(-1px);
  }

  &:disabled {
    cursor: progress;
    opacity: 0.72;
  }
}

.terminal-sidebar__collapsed-action--ssh {
  color: var(--primary-color);
  background: color-mix(in srgb, var(--primary-color) 8%, transparent);
}

.terminal-sidebar__collapsed-action--connecting::after {
  content: '';
  position: absolute;
  right: 5px;
  top: 5px;
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #f59e0b;
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.55);
  animation: terminal-collapsed-pulse 0.9s ease-in-out infinite;
}

.terminal-sidebar__collapsed-action--muted {
  color: var(--ui-text-muted);
  background: color-mix(in srgb, var(--ui-surface-overlay) 72%, transparent);
}

.terminal-sidebar__collapsed-color {
  position: absolute;
  left: 4px;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 999px;
}

.terminal-sidebar__collapsed-divider {
  width: 28px;
  height: 1px;
  flex: 0 0 auto;
  background: var(--ui-border-subtle);
}

@keyframes terminal-collapsed-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.45;
  }
}

/* Main Content Styles */
.terminal-main {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  position: relative;
  background: var(--ui-surface-bg);
}

.terminal-stage {
  box-sizing: border-box;
  display: flex;
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  position: relative;
  padding: 0;
  gap: 0;
  overflow: hidden;
}

.terminal-stage--empty {
  display: none;
}

.terminal-card-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;

  h1 {
    margin: 0 10px;
    font-size: var(--ui-font-size-xl);
    font-weight: 650;
    color: var(--ui-text-primary);
  }

  gt-icon-button svg {
    width: 16px;
    height: 16px;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linejoin: round;
    stroke-linecap: round;
    fill: none;
  }

  gt-button svg {
    width: 14px;
    height: 14px;
  }
}

@container (width < 560px) {
  .terminal-card-tools h1 {
    display: none;
  }
}

.terminal-card-hint {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-canvas {
  display: contents;
}

.terminal-stage--cards {
  .terminal-canvas {
    display: block;
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: clip;
    isolation: isolate;
  }

  .terminal-canvas--board {
    cursor: grab;
    touch-action: none;
    user-select: none;
    background-image: radial-gradient(circle, var(--ui-border-subtle) 1px, transparent 1px);
    background-size: 20px 20px;
  }

  .terminal-canvas--panning {
    cursor: grabbing;
  }

  .terminal-pane-workspace {
    display: block;
    position: absolute;
    inset: 0;
    overflow: visible;
  }

  .terminal-card {
    --terminal-card-header: 36px;
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    border: 1px solid var(--ui-border-subtle);
    background: var(--ui-surface-panel);
    box-shadow: 0 1px 3px color-mix(in srgb, var(--ui-text-primary) 4%, transparent);
    transition:
      transform var(--ui-motion-duration-slow) var(--ui-motion-ease-emphasized),
      width var(--ui-motion-duration-slow) var(--ui-motion-ease-emphasized),
      height var(--ui-motion-duration-slow) var(--ui-motion-ease-emphasized),
      border-color var(--ui-motion-duration-fast) var(--ui-motion-ease-standard);

    &:not(.terminal-card--expanded) {
      border-radius: var(--ui-card-board-radius);
    }

    &[inert] {
      visibility: hidden;
    }

    &.terminal-pane--active,
    &:hover,
    &:focus-within {
      border-color: var(--ui-border-accent);
    }
  }

  .terminal-pane:not(.terminal-card--expanded) {
    padding-top: var(--terminal-card-header);
  }

  .terminal-card--expanded {
    z-index: 2;
    border: none;
  }

  .terminal-canvas--editing .terminal-card {
    transition: none;
  }

  .terminal-card--editing {
    z-index: 3;
    outline: 2px solid var(--primary-color);
    outline-offset: -1px;
  }
}

.terminal-pane-tabs {
  display: flex;
  align-items: center;
  gap: 0;
  min-height: 30px;
  flex-shrink: 0;
  overflow-x: auto;
  border-bottom: 1px solid var(--ui-border-subtle);
  background: color-mix(in srgb, var(--ui-surface-panel) 84%, transparent);
}

.terminal-pane-tab {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  max-width: 220px;
  min-width: 0;
  min-height: 30px;
  height: 30px;
  padding: 0 10px;
  border: none;
  border-right: 1px solid var(--ui-border-subtle);
  border-radius: 0;
  background: transparent;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
  user-select: none;
  transition: all 0.16s ease;
  box-shadow: none;
  transform: none;

  &:active {
    cursor: pointer;
  }

  &:hover:not(:disabled) {
    border-color: var(--ui-border-accent-soft);
    color: var(--ui-text-secondary);
    transform: none;
  }

  ::part(label) {
    display: inline-flex;
    align-items: center;
    justify-content: flex-start;
    gap: 6px;
    min-width: 0;
  }
}

.terminal-pane-tab--active {
  border-color: color-mix(in srgb, var(--primary-color) 28%, var(--ui-border-subtle));
  background: color-mix(in srgb, var(--primary-color) 10%, var(--ui-tabs-active-bg));
  color: color-mix(in srgb, var(--primary-color) 72%, var(--ui-text-primary));
  box-shadow:
    inset 0 -2px 0 var(--primary-color),
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 0 0 1px color-mix(in srgb, var(--primary-color) 12%, transparent);
}

.terminal-pane-tab--drop-target {
  box-shadow: inset 2px 0 0 var(--primary-color);
}

.terminal-pane-tab--drag-placeholder {
  border-right-color: color-mix(in srgb, var(--primary-color) 34%, var(--ui-border-subtle));
  background:
    repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--primary-color) 12%, transparent) 0 6px,
      transparent 6px 12px
    ),
    color-mix(in srgb, var(--ui-surface-panel-muted) 84%, transparent);
  color: color-mix(in srgb, var(--ui-text-muted) 72%, transparent);
  outline: 1px dashed color-mix(in srgb, var(--primary-color) 52%, transparent);
  outline-offset: -4px;
}

.terminal-pane-tab--drag-placeholder .terminal-pane-tab__kind,
.terminal-pane-tab--drag-placeholder .terminal-pane-tab__title {
  opacity: 0.58;
}

.terminal-pane-tab__kind {
  color: var(--primary-color);
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  flex-shrink: 0;
}

.terminal-pane-tab__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-pane-tab__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  border-radius: var(--ui-radius-sm);
  color: var(--ui-text-muted);
  transition:
    background-color 0.14s ease,
    color 0.14s ease;

  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }

  &:hover {
    background: color-mix(in srgb, var(--ui-state-error, #ef4444) 12%, transparent);
    color: var(--ui-state-error, #ef4444);
  }
}

.terminal-pane-workspace {
  position: relative;
  display: grid;
  flex: 1;
  min-width: 0;
  min-height: 0;
  gap: 0;
  overflow: hidden;
  transition:
    grid-template-columns 0.18s ease,
    grid-template-rows 0.18s ease;
}

.terminal-pane-workspace > .terminal-pane > .terminal-viewport {
  margin: 0;
  width: 100%;
  height: 100%;
}

.terminal-stage--tabbed .terminal-pane-workspace,
.terminal-stage--single .terminal-pane-workspace {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}

.terminal-stage--split-horizontal .terminal-pane-workspace {
  grid-auto-flow: row;
  grid-auto-rows: minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
}

.terminal-stage--split-vertical .terminal-pane-workspace {
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}

.terminal-stage--grid .terminal-pane-workspace {
  display: block;
}

.terminal-stage--master-stack .terminal-pane-workspace {
  grid-template-columns: minmax(0, 2fr) minmax(220px, 1fr);
  grid-auto-rows: minmax(0, 1fr);
}

.terminal-stage--single.terminal-stage--master-stack .terminal-pane-workspace {
  grid-template-columns: minmax(0, 1fr);
}

.terminal-stage--master-stack .terminal-pane:first-child {
  grid-row: 1 / -1;
}

.terminal-stage--dwindle .terminal-pane-workspace {
  display: block;
}

.terminal-stage--grid .terminal-pane,
.terminal-stage--dwindle .terminal-pane {
  position: absolute;
}

.terminal-pane {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid rgba(148, 163, 184, 0.18);
  border-radius: 0;
  background: var(--ui-surface-panel);
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease,
    opacity 0.16s ease,
    transform 0.18s ease,
    left 0.18s ease,
    top 0.18s ease,
    width 0.18s ease,
    height 0.18s ease;
}

.terminal-stage--dwindle .terminal-pane {
  position: absolute;
}

.terminal-pane--active {
  border-color: rgba(102, 204, 255, 0.66);
  box-shadow:
    inset 0 0 0 1px rgba(102, 204, 255, 0.3),
    inset 0 1px 0 rgba(255, 255, 255, 0.06),
    0 0 0 1px color-mix(in srgb, var(--primary-color) 18%, transparent),
    0 8px 22px color-mix(in srgb, var(--primary-color) 10%, transparent);
}

.terminal-pane--active .terminal-pane__header {
  border-bottom-color: color-mix(in srgb, var(--primary-color) 38%, var(--ui-border-subtle));
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--primary-color) 18%, var(--ui-surface-panel)) 0%,
    color-mix(in srgb, var(--primary-color) 9%, var(--ui-surface-panel)) 100%
  );
  color: var(--ui-text-primary);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    inset 0 -1px 0 color-mix(in srgb, var(--primary-color) 22%, transparent);
}

.terminal-pane--drag-placeholder {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--primary-color) 48%, rgba(148, 163, 184, 0.22));
  background:
    repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--primary-color) 10%, transparent) 0 8px,
      transparent 8px 16px
    ),
    color-mix(in srgb, var(--ui-surface-panel-muted) 90%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-color) 18%, transparent);
}

.terminal-pane--drag-placeholder > :not(.terminal-pane__header) {
  opacity: 0;
  pointer-events: none;
}

.terminal-pane--drag-placeholder .terminal-pane__header {
  border-bottom-color: color-mix(in srgb, var(--primary-color) 24%, transparent);
  background: color-mix(in srgb, var(--ui-surface-panel-muted) 86%, transparent);
}

.terminal-pane--drop-target {
  box-shadow: inset 0 0 0 2px rgba(102, 204, 255, 0.55);
}

.terminal-pane__header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 10px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  background: color-mix(in srgb, var(--ui-surface-panel) 86%, rgba(15, 23, 42, 0.34));
  color: var(--ui-text-secondary);
  cursor: grab;
  user-select: none;
  flex-shrink: 0;
  font-size: var(--ui-font-size-xs);
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    color 0.2s ease;

  &:active {
    cursor: grabbing;
  }
}

.terminal-pane__kind {
  color: var(--primary-color);
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
}

.terminal-pane__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.terminal-pane__status {
  margin-left: auto;
  color: var(--ui-text-muted);
  font-size: 10px;
  text-transform: uppercase;
}

.terminal-pane__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  min-height: 22px;
  padding: 0;
  margin-left: 2px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  opacity: 0.72;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    opacity 0.14s ease;
  transform: none;

  &:hover:not(:disabled) {
    background: rgba(239, 68, 68, 0.16);
    color: #ef4444;
    opacity: 1;
    transform: none;
  }

  svg {
    fill: none;
    stroke: currentColor;
  }
}

.terminal-pane .terminal-viewport {
  border: none;
  border-radius: 0;
}

.terminal-pane__connecting {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  flex: 1;
  min-width: 0;
  min-height: 0;
  background:
    radial-gradient(circle at 50% 42%, rgba(102, 204, 255, 0.12), transparent 34%),
    var(--ui-surface-panel);
  color: var(--ui-text-primary);
}

.terminal-pane__connecting-spinner {
  width: 28px;
  height: 28px;
  border: 2px solid rgba(102, 204, 255, 0.22);
  border-top-color: var(--primary-color);
  border-radius: 50%;
  animation: terminal-connecting-spin 0.9s linear infinite;
  flex-shrink: 0;
}

.terminal-pane__connecting-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;

  strong,
  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  strong {
    font-size: var(--ui-font-size-sm);
    font-weight: 700;
  }

  span {
    color: var(--ui-text-muted);
    font-family: var(--ui-font-family-mono);
    font-size: var(--ui-font-size-xs);
  }
}

@keyframes terminal-connecting-spin {
  to {
    transform: rotate(360deg);
  }
}

.terminal-pane-drag-preview {
  position: fixed;
  z-index: var(--ui-z-popover);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 260px;
  height: 30px;
  padding: 0 11px;
  border: 1px solid rgba(102, 204, 255, 0.42);
  border-radius: 0;
  background: color-mix(in srgb, var(--ui-surface-panel) 90%, rgba(102, 204, 255, 0.12));
  color: var(--ui-text-primary);
  box-shadow:
    0 10px 28px rgba(0, 0, 0, 0.24),
    0 0 0 1px rgba(102, 204, 255, 0.1);
  pointer-events: none;
  transform: translate3d(0, 0, 0) scale(0.94);
  transform-origin: top left;
  transition:
    opacity 0.12s ease,
    box-shadow 0.12s ease;
  backdrop-filter: var(--ui-acrylic-filter);
  -webkit-backdrop-filter: var(--ui-acrylic-filter);
}

.terminal-pane-drag-preview__kind {
  color: var(--primary-color);
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  flex-shrink: 0;
}

.terminal-pane-drag-preview__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--ui-font-size-xs);
  font-weight: 700;
}

.terminal-pane-resizer {
  position: absolute;
  z-index: var(--ui-z-floating);
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  transition:
    background-color 0.12s ease,
    box-shadow 0.12s ease;
  transform: none;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    background: transparent;
    transition:
      background-color 0.12s ease,
      box-shadow 0.12s ease;
  }

  &:hover::after,
  &:focus-visible::after {
    background: rgba(102, 204, 255, 0.55);
    box-shadow: 0 0 10px rgba(102, 204, 255, 0.28);
  }
}

.terminal-pane-resizer--vertical {
  width: 8px;
  min-height: 100%;
  transform: translateX(-50%);
  cursor: col-resize;

  &::after {
    left: 3px;
    right: 3px;
  }
}

.terminal-pane-resizer--horizontal {
  min-width: 100%;
  height: 8px;
  transform: translateY(-50%);
  cursor: row-resize;

  &::after {
    top: 3px;
    bottom: 3px;
  }
}

body.terminal-pane-resizing {
  cursor: grabbing;
  user-select: none;
}

body.terminal-pane-resizing .terminal-pane,
body.terminal-pane-resizing .terminal-pane-workspace {
  transition: none;
}

.terminal-stage--grid .terminal-pane-resizer--vertical {
  min-height: 0;
}

.terminal-stage--grid .terminal-pane-resizer--horizontal {
  min-width: 0;
}

body.terminal-pane-dragging-active {
  cursor: grabbing;
  user-select: none;
}

body.terminal-pane-dragging-active .terminal-pane,
body.terminal-pane-dragging-active .terminal-pane-tab {
  cursor: grabbing;
}

.terminal-port-forward-overlay {
  position: absolute;
  inset: 0;
  z-index: var(--ui-z-docked);
  background: rgba(0, 0, 0, 0.12);
}

.terminal-stage__path {
  min-width: 0;
  color: var(--primary-color);
  font-size: var(--ui-font-size-sm);
  font-family: var(--ui-font-family-mono);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;

  &::first-line {
    color: var(--ui-text-primary);
  }
}

.terminal-stage__error {
  flex-shrink: 0;
  color: var(--ui-state-error);
  font-size: var(--ui-font-size-xs);
}

.terminal-empty {
  display: flex;
  flex: 1;
  min-width: 0;
  margin: 16px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  border-radius: var(--ui-radius-lg);
  background: var(--ui-surface-panel);
  border: 1px solid var(--ui-border-subtle);
}

.terminal-empty__title {
  font-size: var(--ui-font-size-xl);
  font-weight: 600;
  color: var(--ui-text-primary);
}

.terminal-empty__desc {
  max-width: 420px;
  text-align: center;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-sm);
  line-height: 1.6;
}

.terminal-empty__error {
  max-width: min(560px, 80%);
  padding: 10px 12px;
  border: 1px solid rgba(var(--ui-state-error-rgb, 239 68 68), 0.28);
  border-radius: var(--ui-radius-md);
  background: rgba(var(--ui-state-error-rgb, 239 68 68), 0.1);
  color: var(--ui-state-error, #ef4444);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
  text-align: center;
  overflow-wrap: anywhere;
}

.terminal-empty__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.terminal-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
  margin: 10px 12px 0;
  padding: 9px 12px;
  border-radius: var(--ui-radius-md);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;

  &--error {
    border: 1px solid rgba(var(--ui-state-error-rgb, 239 68 68), 0.28);
    background: rgba(var(--ui-state-error-rgb, 239 68 68), 0.1);
    color: var(--ui-state-error, #ef4444);
  }
}

.terminal-alert__detail {
  display: inline-block;
  margin-left: 6px;
  color: var(--ui-text-muted);
  font-family: var(--ui-font-family-mono);
  overflow-wrap: anywhere;
}

.terminal-alert__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

/* Status Bar Styles */
.terminal-statusbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 6px 16px;
  background: var(--ui-surface-panel-muted);
  border-top: 1px solid var(--ui-border-subtle);
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-muted);
}

// Let the native acrylic show through the terminal shell.
.surface-acrylic,
.surface-liquid-glass {
  .terminal-page,
  .terminal-main,
  .terminal-stage,
  .terminal-pane-workspace {
    background: transparent;
  }

  .terminal-sidebar {
    background: color-mix(in srgb, var(--theme-surface) 18%, transparent);
  }

  .terminal-statusbar {
    background: color-mix(in srgb, var(--theme-surface) 20%, transparent);
  }
}

.light.surface-acrylic,
.light.surface-liquid-glass {
  .terminal-pane__header {
    background: var(--ui-surface-glass-strong);
  }

  .terminal-pane--active .terminal-pane__header {
    background: color-mix(in srgb, var(--primary-color) 22%, var(--ui-surface-glass-strong));
  }

  .terminal-pane__kind,
  .terminal-pane__status {
    color: inherit;
  }

  .terminal-pane .terminal-viewport--custom-bg {
    background-color: var(--terminal-acrylic-bg);
  }
}

.dark.surface-acrylic,
.dark.surface-liquid-glass {
  .terminal-pane {
    background: color-mix(in srgb, var(--ui-surface-panel) 38%, rgba(15, 23, 42, 0.72));
  }

  .terminal-pane__header {
    background: color-mix(in srgb, rgba(15, 23, 42, 0.8) 82%, transparent);
  }
}

.terminal-statusbar__left {
  display: flex;
  align-items: center;
  min-width: 0;
}

.terminal-statusbar__right {
  display: flex;
  gap: 12px;
  align-items: center;
  min-width: 0;
  white-space: nowrap;
}

.statusbar-forward-list {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: min(420px, 48vw);
  overflow-x: auto;
  overflow-y: hidden;

  &::-webkit-scrollbar {
    height: 0;
  }
}

.statusbar-forward-list__label {
  flex: 0 0 auto;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.statusbar-forward-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  gap: 4px;
  height: 22px;
  min-height: 22px;
  padding: 0 7px;
  border: 1px solid rgba(34, 197, 94, 0.34);
  border-radius: var(--ui-radius-sm);
  background: rgba(34, 197, 94, 0.12);
  color: #22c55e;
  font-family: var(--ui-font-family-mono);
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease,
    color 0.18s ease;
  box-shadow: none;
  transform: none;

  &:hover:not(:disabled) {
    border-color: rgba(34, 197, 94, 0.62);
    background: rgba(34, 197, 94, 0.2);
    color: #4ade80;
    transform: none;
  }

  ::part(label) {
    gap: 4px;
  }
}

.statusbar-forward-chip__type {
  color: var(--ui-text-muted);
  font-size: 9px;
  font-weight: 800;
}

.statusbar-forward-chip__port {
  font-size: var(--ui-font-size-xs);
  font-weight: 700;
}

// ── SSH Password Prompt ───────────────────────────────────────

.ssh-pwd-dialog {
  width: 100%;
  border-radius: var(--ui-radius-lg);
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4);

  &__header {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: var(--ui-font-size-lg);
    font-weight: 700;
    color: var(--ui-text-primary);

    svg {
      color: var(--primary-color);
    }
  }

  &__sub {
    margin: 0;
    font-size: var(--ui-font-size-xs);
    font-family: var(--ui-font-family-mono);
    color: var(--ui-text-muted);
  }

  &__input:is(gt-input) {
    width: 100%;
    box-sizing: border-box;
    border-radius: var(--ui-radius-md);
    font-size: var(--ui-font-size-md);
  }

  &__actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
}

.ssh-pwd-btn {
  padding: 7px 18px;
  border-radius: var(--ui-radius-md);
  border: none;
  font-size: var(--ui-font-size-sm);
  font-weight: 600;
  transition: all 0.18s;
  box-shadow: none;
  transform: none;
}

.ssh-pwd-btn--cancel {
  background: var(--ui-surface-overlay);
  color: var(--ui-text-secondary);

  &:hover:not(:disabled) {
    background: var(--ui-surface-panel);
    transform: none;
  }
}

.ssh-pwd-btn--confirm {
  background: var(--primary-color);
  color: #fff;

  &:hover:not(:disabled) {
    filter: brightness(1.1);
    transform: none;
  }
}

// Dialog fade transition
.dialog-fade-enter-active,
.dialog-fade-leave-active {
  transition: opacity 0.2s ease;

  .ssh-pwd-dialog {
    transition: transform 0.2s ease;
  }
}

.dialog-fade-enter-from,
.dialog-fade-leave-to {
  opacity: 0;

  .ssh-pwd-dialog {
    transform: translateY(-12px) scale(0.97);
  }
}
</style>
