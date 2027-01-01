import type { PluginEventEnvelope, PluginEventName } from './events.js';
import type { PluginSettingScope } from './settings.js';

export type PluginTrustLevel = 'sandboxed' | 'trusted';
export type PluginRuntimeKind = 'ui' | 'worker' | 'hybrid' | 'host' | 'native-ui';
export type PluginPermission = string;

export interface PluginThemeDescriptor {
  mode: 'light' | 'dark';
  tokensVersion: string;
}
export interface PluginDevSession {
  pluginId: string;
  rootPath: string;
  uiUrl?: string;
  workerUrl?: string;
  /** Relative executable path for native-ui development sessions. */
  nativeEntry?: string;
  host: '127.0.0.1';
  port?: number;
  sessionToken: string;
  processId?: number;
  startedAt: string;
}
export interface PluginRuntimeContext {
  widget?: { widgetId: string; instanceId: string; colSpan: number; rowSpan: number };
  pluginId: string;
  pageId?: string;
  trustLevel: PluginTrustLevel;
  runtime: PluginRuntimeKind;
  permissions: PluginPermission[];
}

export interface KnowledgeEditorDocumentContext {
  pageHandle: string;
  assetHandle: string;
  formatId: string;
  fileName: string;
  mimeType: string;
  readOnly: boolean;
  currentVersion: number;
}

export interface KnowledgeEditorAsset {
  bytesBase64: string;
  fileName: string;
  mimeType: string;
  version: number;
}

export interface KnowledgeEditorAssetMetadata {
  assetHandle: string;
  fileName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  hash: string;
  version: number;
}

export interface KnowledgeEditorHostApi {
  getDocumentContext: () => Promise<KnowledgeEditorDocumentContext>;
  getAssetMetadata: () => Promise<KnowledgeEditorAssetMetadata>;
  readWorkingAsset: () => Promise<KnowledgeEditorAsset>;
  saveWorkingAsset: (input: {
    bytesBase64: string;
    fileName?: string;
    mimeType?: string;
    expectedVersion: number;
  }) => Promise<{ assetHandle: string; version: number; hash: string }>;
  saveDerivedContent: (input: {
    contentText: string;
    contentMarkdown?: string;
    pluginSchemaVersion?: string;
    expectedVersion?: number;
  }) => Promise<void>;
  exportFile: (input: {
    bytesBase64: string;
    fileName: string;
    mimeType: string;
  }) => Promise<string>;
  setDirty: (dirty: boolean) => Promise<void>;
  setReady: (input: { canEdit: boolean; canSave: boolean }) => Promise<void>;
  onLibraryImport: (listener: (libraryUrl: string) => void) => () => void;
  getSessionState: () => Promise<import('./knowledge_editor.js').KnowledgeEditorSessionState>;
  requestClose: () => Promise<import('./knowledge_editor.js').KnowledgeEditorCloseResult>;
  forceClose: () => Promise<void>;
  forSession: (
    editorSessionToken: string
  ) => import('./knowledge_editor.js').KnowledgeEditorSessionApi;
}

export interface PluginKnowledgeLibrary {
  handle: string;
  name: string;
  description: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface PluginKnowledgeSpace {
  handle: string;
  libraryHandle: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  sortOrder: number;
}
export interface PluginKnowledgeNode {
  handle: string;
  parentHandle?: string;
  title: string;
  nodeType: string;
  sortOrder: number;
  isArchived: boolean;
  isFavorite: boolean;
  updatedAt: string;
}
export interface PluginKnowledgeSearchInput {
  query: string;
  libraryHandle?: string;
  spaceHandle?: string;
  limit?: number;
}
export interface PluginKnowledgeSearchResult {
  handle: string;
  sourceType: string;
  title: string;
  snippet: string;
  score: number;
  updatedAt: string;
}
export interface PluginKnowledgePage {
  handle: string;
  title: string;
  pageType: string;
  contentMarkdown: string;
  contentText: string;
  propertiesJson?: string;
  createdAt: string;
  updatedAt: string;
}
export interface PluginKnowledgeCreatePageInput {
  libraryHandle: string;
  spaceHandle?: string;
  parentHandle?: string;
  title: string;
  pageType?: 'markdown' | 'block' | 'canvas' | 'external_document';
  contentMarkdown?: string;
  contentText?: string;
  propertiesJson?: string;
}
export interface PluginKnowledgeUpdatePageInput {
  title?: string;
  contentMarkdown?: string;
  contentText?: string;
  propertiesJson?: string;
}
export interface PluginTodoList {
  handle: string;
  name: string;
  icon: string;
  themeColor: string;
  incompleteCount: number;
}
export interface PluginTodoSearchInput {
  query: string;
}
export interface PluginTodoSearchResult {
  handle: string;
  title: string;
  note: string;
  isCompleted: boolean;
  dueDate?: string;
  updatedAt: string;
}
export interface PluginTodoItem {
  handle: string;
  listHandle: string;
  title: string;
  note: string;
  isCompleted: boolean;
  isImportant: boolean;
  isMyDay: boolean;
  dueDate?: string;
  repeatRule?: string;
  createdAt: string;
  updatedAt: string;
}
export interface PluginTodoCreateInput {
  listHandle: string;
  title: string;
  note?: string;
  isImportant?: boolean;
  isMyDay?: boolean;
  dueDate?: string;
  repeatRule?: string;
}
export interface PluginTodoUpdateInput {
  title?: string;
  note?: string;
  isImportant?: boolean;
  isMyDay?: boolean;
  myDayDate?: string;
  dueDate?: string;
  repeatRule?: string;
}
export type { PluginCommandExecution } from './command_transport.js';
export type PluginCommandHandler = (
  payload: unknown,
  execution: import('./command_transport.js').PluginCommandExecution
) => unknown | Promise<unknown>;
export interface PluginCapabilitySummary {
  [key: string]: string[];
}
export interface PluginPageDescriptor {
  pluginId: string;
  pageId: string;
  title: string;
  routePath: string;
  openMode?: 'main' | 'window' | 'both';
  icon?: string;
  description?: string;
  trustLevel: PluginTrustLevel;
  showDevToolsButton?: boolean;
}
export interface PluginCredentialReference {
  secretKey: string;
  allowedOrigins: string[];
  headerName?: 'Cookie';
}
export interface NetworkRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  responseType?: 'json' | 'text' | 'bytes';
  followRedirects?: boolean;
  credential?: PluginCredentialReference;
  timeoutMs?: number;
  maxBytes?: number;
}
export interface NetworkResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  finalUrl: string;
}
export interface FileGrant {
  id: string;
  pluginId: string;
  purpose: string;
  rootPath: string;
  accessMode: 'read' | 'write' | 'read-write';
  expiresAt: string;
  maxBytes: number;
  revoked: boolean;
}
export interface JobRecord {
  id: string;
  pluginId: string;
  parentJobId?: string;
  kind: string;
  status: string;
  progress: number;
  currentStep?: string;
  input: unknown;
  output?: unknown;
  error?: unknown;
  createdAt: string;
  updatedAt: string;
}
export interface MediaProbe {
  durationMs?: number;
  width?: number;
  height?: number;
  bitrate?: number;
  mimeType?: string;
  streams: Array<{
    kind: 'audio' | 'video' | 'subtitle' | 'data';
    codec?: string;
    language?: string;
  }>;
}
export interface MediaTags {
  [key: string]: string | undefined;
}
export interface PreviewGrant {
  id: string;
  pluginId: string;
  url: string;
  expiresAt: string;
  mimeType?: string;
}
export interface NotificationPayload {
  type: 'text' | 'image' | 'richText';
  size: 'sm' | 'md' | 'lg';
  tone?: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  message?: string;
  duration?: number;
  icon?: string;
  [key: string]: unknown;
}

export interface ModelPythonEnvironment {
  id: string;
  label: string;
  pythonPath: string;
  version: string;
  kind: 'system' | 'conda' | 'managed' | 'venv' | 'uv';
  condaPath?: string;
  manager?: 'venv' | 'conda' | 'uv';
  managed?: boolean;
  active?: boolean;
  prefix?: string;
}

export type ModelPackageManager = 'pip' | 'uv' | 'conda';
export interface ModelEnvironmentSnapshot {
  environments: ModelPythonEnvironment[];
  tools: Array<{ kind: 'python' | 'conda' | 'uv'; path: string; version: string }>;
  activeId?: string;
  errors: string[];
}
export interface ModelEnvironmentCreateInput {
  name: string;
  manager: 'venv' | 'conda' | 'uv';
  pythonVersion: string;
  baseId?: string;
}
export interface ModelPackageRecord {
  name: string;
  version: string;
  source?: string;
}
export interface ModelPackageChangeInput {
  environmentId: string;
  manager: ModelPackageManager;
  action: 'install' | 'upgrade' | 'remove';
  packages: string[];
}
export interface ModelDependencyProfile {
  id: string;
  label: string;
  device: 'cpu' | 'cuda';
  cudaVersion?: string;
  packages: string[];
  indexUrl: string;
}
export interface ModelRuntimeDiagnostics {
  platform: string;
  architecture: string;
  environmentRoot: string;
  cacheRoot: string;
  freeBytes?: number;
  driverCudaMax?: string;
  gpus: Array<{ index: number; name: string; driverVersion: string; memoryMiB: number }>;
  toolkits: Array<{ path: string; version: string }>;
  framework?: {
    python: string;
    probeStatus?: 'ready' | 'failed' | 'not-installed';
    errorCode?: 'OPENMP_RUNTIME_CONFLICT' | 'FRAMEWORK_PROBE_FAILED';
    openmpLibraries?: string[];
    torch?: string;
    numpy?: string;
    cudaRuntime?: string;
    cudnn?: number;
    cudaAvailable: boolean;
    devices: string[];
    architectures: string[];
    kernelTest: boolean;
    error?: string;
    onnxruntime?: string;
    tensorrt?: string;
  };
  warnings: string[];
}

export interface ModelFileHandle {
  id: string;
  name: string;
  kind: 'input' | 'weights' | 'output';
}

export interface ModelInferenceInput {
  inputId: string;
  weightsId: string;
  outputId: string;
  options: Record<string, string | number | boolean>;
}

export type AndroidDeviceState =
  'device' | 'unauthorized' | 'offline' | 'bootloader' | 'no-permissions' | 'unknown';
export type AndroidTransport = 'adb-usb' | 'adb-tcpip' | 'fastboot-usb';
export interface AndroidDevice {
  serial: string;
  state: AndroidDeviceState;
  transport: AndroidTransport;
  model?: string;
  product?: string;
  androidVersion?: string;
  sdkLevel?: number;
  usb?: boolean;
}
export interface AndroidSession {
  sessionId: string;
  deviceSerial: string;
  mode: 'mirror-control' | 'audio-only' | 'otg';
  keyboard: 'sdk' | 'uhid' | 'aoa' | 'disabled';
  mouse: 'sdk' | 'uhid' | 'aoa' | 'disabled';
  pid?: number;
  ownerPluginId?: string;
  status: 'starting' | 'running' | 'stopping' | 'exited' | 'failed';
  startedAt: string;
  errorCode?: string;
  errorMessage?: string;
}
export interface AndroidDeviceEvent {
  devices: AndroidDevice[];
  timestamp: string;
}
export interface AndroidSessionEvent {
  type: 'created' | 'started' | 'stopped' | 'exited' | 'failed' | 'device-disconnected';
  session: AndroidSession;
  timestamp: string;
}

export type PluginStorageOperation =
  { type: 'set'; key: string; value: unknown } | { type: 'delete'; key: string };

/** Aggregate system utilization. Percentages are whole numbers from 0 to 100. */
export interface PluginSystemResourceUsage {
  /** Unix time in milliseconds. Host reads within one second share a sample. */
  readonly sampledAt: number;
  /** Null until two valid CPU readings exist or after more than five seconds idle. */
  readonly cpuPercent: number | null;
  /** Null if physical memory usage is unavailable. */
  readonly memoryPercent: number | null;
}

export interface PluginRuntimeApi {
  desktop: import('./desktop_instances.js').PluginDesktopApi;
  ssh: import('./ssh.js').PluginSshApi;
  browser: import('./browser.js').BrowserPluginApi;
  nativeCore: import('./native_core.js').NativeCoreApi;
  process: import('./processes.js').PluginProcessApi;
  autoHotkey: import('./autohotkey.js').PluginAutoHotkeyApi;
  remoteUI: import('./remote_ui.js').RemoteWorkerApi;
  events: {
    on: <N extends PluginEventName>(
      name: N,
      listener: (event: PluginEventEnvelope<N>) => void
    ) => () => void;
  };
  settings: {
    get: (key: string, scope?: PluginSettingScope) => Promise<unknown>;
    list: (scope?: PluginSettingScope) => Promise<Record<string, unknown>>;
    set: (key: string, value: unknown, scope?: PluginSettingScope) => Promise<void>;
    reset: (key: string, scope?: PluginSettingScope) => Promise<void>;
    onChanged: (
      listener: (change: PluginEventEnvelope<'settings.changed'>['data']) => void
    ) => () => void;
  };
  i18n: {
    getLocale: () => Promise<string>;
    onLocaleChanged: (listener: (locale: string) => void) => () => void;
  };
  widgets: {
    refresh: (widgetId: string, instanceId?: string) => Promise<void>;
  };
  getContext: () => Promise<PluginRuntimeContext>;
  lifecycle: { ready: () => Promise<void> };
  knowledgeEditor?: KnowledgeEditorHostApi;
  knowledge: {
    listLibraries: () => Promise<PluginKnowledgeLibrary[]>;
    listSpaces: (libraryHandle: string) => Promise<PluginKnowledgeSpace[]>;
    listNodes: (input?: {
      libraryHandle?: string;
      spaceHandle?: string;
      parentHandle?: string;
    }) => Promise<PluginKnowledgeNode[]>;
    search: (input: PluginKnowledgeSearchInput) => Promise<PluginKnowledgeSearchResult[]>;
    readPage: (handle: string) => Promise<PluginKnowledgePage>;
    createPage: (input: PluginKnowledgeCreatePageInput) => Promise<PluginKnowledgePage>;
    updatePage: (
      handle: string,
      input: PluginKnowledgeUpdatePageInput
    ) => Promise<PluginKnowledgePage>;
    deletePage: (handle: string) => Promise<void>;
    deleteNode: (handle: string) => Promise<void>;
  };
  todo: {
    listLists: () => Promise<PluginTodoList[]>;
    search: (input: PluginTodoSearchInput) => Promise<PluginTodoSearchResult[]>;
    read: (handle: string) => Promise<PluginTodoItem>;
    create: (input: PluginTodoCreateInput) => Promise<PluginTodoItem>;
    update: (handle: string, input: PluginTodoUpdateInput) => Promise<PluginTodoItem>;
    complete: (handle: string) => Promise<PluginTodoItem>;
    delete: (handle: string) => Promise<void>;
  };
  models: {
    listPython: () => Promise<ModelPythonEnvironment[]>;
    installMiniforge: () => Promise<ModelPythonEnvironment[]>;
    createEnvironment: (baseId: string) => Promise<ModelPythonEnvironment>;
    checkDependencies: (device: 'cpu' | 'cuda') => Promise<boolean>;
    installDependencies: (device: 'cpu' | 'cuda', profileId?: string) => Promise<JobRecord>;
    getEnvironmentSnapshot: () => Promise<ModelEnvironmentSnapshot>;
    importEnvironment: () => Promise<ModelPythonEnvironment | null>;
    createManagedEnvironment: (input: ModelEnvironmentCreateInput) => Promise<JobRecord>;
    selectEnvironment: (id: string) => Promise<ModelPythonEnvironment>;
    clearActiveEnvironment: () => Promise<void>;
    removeEnvironment: (id: string) => Promise<JobRecord>;
    listPackages: (id: string, manager: ModelPackageManager) => Promise<ModelPackageRecord[]>;
    changePackages: (input: ModelPackageChangeInput) => Promise<JobRecord>;
    checkPackages: (
      id: string,
      manager: ModelPackageManager
    ) => Promise<{ ok: boolean; details: string }>;
    exportPackages: (id: string, manager: ModelPackageManager) => Promise<string>;
    inspectRuntime: (id?: string) => Promise<ModelRuntimeDiagnostics>;
    getDependencyProfiles: () => Promise<ModelDependencyProfile[]>;
    pickFile: (kind: ModelFileHandle['kind']) => Promise<ModelFileHandle | null>;
    startInference: (input: ModelInferenceInput) => Promise<JobRecord>;
    cancel: (jobId: string) => Promise<JobRecord>;
  };
  workspace: { getCurrent: () => Promise<{ workspaceKey: string; name: string }> };
  data: {
    getCapabilities: () => Promise<string[]>;
    listUsers: (offset?: number, limit?: number) => Promise<Array<{ id: number; name: string }>>;
    listProjects: (
      offset?: number,
      limit?: number
    ) => Promise<Array<{ id: number; name: string; status: string }>>;
  };
  storage: {
    delete: (key: string) => Promise<void>;
    keys: (prefix?: string) => Promise<string[]>;
    batch: (operations: PluginStorageOperation[]) => Promise<void>;
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<void>;
  };
  navigation: {
    openRoute: (route: string) => Promise<void>;
    /** Opens one of this plugin's pages in the main window with an optional page target. */
    openPage: (pageId: string, pageTarget?: string) => Promise<void>;
  };
  commands: {
    execute: (
      commandId: string,
      payload?: unknown
    ) => Promise<{ accepted: boolean; result?: unknown }>;
    register: (commandId: string, handler?: PluginCommandHandler) => Promise<void>;
  };
  ui: {
    getPages: () => Promise<PluginPageDescriptor[]>;
    getTheme: () => Promise<PluginThemeDescriptor>;
    onThemeChanged: (listener: (theme: PluginThemeDescriptor) => void) => () => void;
  };
  system: {
    getCapabilities: () => Promise<string[]>;
    /** Requires system.metrics.read. Stop polling when no visible views remain. */
    getResourceUsage: () => Promise<PluginSystemResourceUsage>;
    requestClipboardText: () => Promise<string | null>;
    writeClipboardText: (text: string) => Promise<void>;
    showNotification: (payload: NotificationPayload) => Promise<void>;
    showInAppNotification: (payload: NotificationPayload) => Promise<void>;
    openExternal: (url: string) => Promise<void>;
  };
  logger: {
    info: (message: string, meta?: unknown) => Promise<void>;
    error: (message: string, meta?: unknown) => Promise<void>;
  };
  /** Requires network.fetch. The optional network.unrestricted grant expands allowed destinations. */
  network: { fetch: (input: NetworkRequest) => Promise<NetworkResponse> };
  files: {
    watch: (grantId: string) => Promise<void>;
    unwatch: (grantId: string) => Promise<void>;
    createDataGrant: (accessMode?: FileGrant['accessMode']) => Promise<FileGrant>;
    pickDirectoryGrant: (accessMode?: FileGrant['accessMode']) => Promise<FileGrant | null>;
    revoke: (grantId: string) => Promise<void>;
    read: (grantId: string, targetPath: string) => Promise<string>;
    write: (grantId: string, targetPath: string, bytesBase64: string) => Promise<void>;
  };
  downloads: {
    direct: (input: {
      url: string;
      grantId: string;
      fileName: string;
      headers?: Record<string, string>;
    }) => Promise<string>;
  };
  jobs: {
    create: (kind: string, input: unknown, parentJobId?: string) => Promise<JobRecord>;
    list: () => Promise<JobRecord[]>;
    get: (id: string) => Promise<JobRecord>;
    update: (id: string, input: unknown) => Promise<JobRecord>;
    cancel: (id: string) => Promise<JobRecord>;
    retry: (sourceId: string) => Promise<JobRecord>;
    onEvent: (listener: (job: JobRecord) => void) => () => void;
  };
  capabilities: {
    discover: (
      query?: import('./capability_contract.js').PluginCapabilityQuery
    ) => Promise<import('./capability_contract.js').PluginCapabilityProviderSummary[]>;
    setDefaultProvider: (capabilityId: string, providerPluginId?: string) => Promise<void>;
    readGrant: (handle: string, offset: number, length: number) => Promise<Uint8Array>;
    onAvailabilityChanged: (
      listener: (event: import('./capability_contract.js').PluginCapabilityAvailability) => void
    ) => () => void;
    register: (
      capabilityId: string,
      handler: (operation: string, payload?: unknown) => unknown | Promise<unknown>
    ) => Promise<void>;
    list: () => Promise<
      Array<{
        pluginId: string;
        id: string;
        qualifiedId: string;
        kind: string;
        operations: string[];
        match?: { hosts?: string[]; schemes?: string[]; mimeTypes?: string[] };
      }>
    >;
    resolveByUrl: (url: string) => Promise<
      Array<{
        pluginId: string;
        id: string;
        qualifiedId: string;
        kind: string;
        operations: string[];
      }>
    >;
    invoke: (input: import('./capability_contract.js').PluginCapabilityRequest) => Promise<unknown>;
  };
  media: import('./media_playback.js').MediaPlaybackApi & {
    probe: (grantId: string, targetPath: string) => Promise<MediaProbe>;
    transcode: (input: unknown) => Promise<string>;
    preview: (
      url: string,
      mimeType?: string,
      headers?: Record<string, string>,
      credential?: PluginCredentialReference
    ) => Promise<PreviewGrant>;
    writeTags: (grantId: string, targetPath: string, tags: MediaTags) => Promise<string>;
  };
  music: {
    sources: import('./music_source.js').MusicSourceRegistryApi;
  };
  android: {
    devices: {
      list: () => Promise<AndroidDevice[]>;
      onChanged: (listener: (event: AndroidDeviceEvent) => void) => () => void;
    };
    sessions: {
      list: () => Promise<AndroidSession[]>;
      startMirror: (input: {
        deviceSerial: string;
        keyboard?: 'uhid' | 'sdk';
        mouse?: 'uhid' | 'sdk';
      }) => Promise<AndroidSession>;
      startAudio: (input: {
        deviceSerial: string;
        duplicateOnDevice?: boolean;
      }) => Promise<AndroidSession>;
      startOtg: (input: {
        deviceSerial: string;
        keyboard?: boolean;
        mouse?: boolean;
      }) => Promise<AndroidSession>;
      stop: (sessionId: string) => Promise<void>;
      onEvent: (listener: (event: AndroidSessionEvent) => void) => () => void;
    };
    fastboot: {
      list: () => Promise<AndroidDevice[]>;
      getVars: (deviceSerial: string, names: string[]) => Promise<Record<string, string>>;
      reboot: (deviceSerial: string, target?: 'system' | 'bootloader') => Promise<void>;
    };
  };
  ftp: {
    listProfiles: () => Promise<import('./ftp.js').PluginFtpProfile[]>;
    listSessions: () => Promise<import('./ftp.js').PluginFtpSession[]>;
    connect: (profileId: string) => Promise<import('./ftp.js').PluginFtpSession>;
    disconnect: (sessionId: string) => Promise<void>;
    listRemoteDirectory: (
      sessionId: string,
      remotePath: string
    ) => Promise<import('./ftp.js').PluginFtpDirectoryEntry[]>;
    transfer: (
      input: import('./ftp.js').PluginFtpTransferInput
    ) => Promise<import('./ftp.js').PluginFtpTransferTask>;
  };
  secrets: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, value: string) => Promise<void>;
    delete: (key: string) => Promise<void>;
  };
}
