import { createPlaybackApi } from './media_playback.js';
import { createMusicSourceApi } from './music_source.js';
import { createPluginEvents } from './event_client.js';
import { createCommandTransport } from './command_transport.js';
import type { KnowledgeEditorHostApi, PluginRuntimeApi, PluginThemeDescriptor } from './contracts';

export type PluginRuntimeInvoke = (channel: string, ...args: unknown[]) => Promise<unknown>;
export type PluginRuntimeSubscribe = (
  channel: string,
  listener: (payload: unknown) => void
) => () => void;

export function createPluginApi(
  invoke: PluginRuntimeInvoke,
  subscribe?: PluginRuntimeSubscribe
): PluginRuntimeApi {
  const call = <T>(channel: string, ...args: unknown[]) => invoke(channel, ...args) as Promise<T>;
  const commandHandlers = createCommandTransport(invoke, subscribe);
  const capabilityHandlers = new Map<
    string,
    (operation: string, payload?: unknown) => unknown | Promise<unknown>
  >();
  subscribe?.('plugin-runtime:capability:invoke', (payload) => {
    const input = payload as {
      requestId?: string;
      capabilityId?: string;
      operation?: string;
      payload?: unknown;
    };
    if (!input?.requestId || !input.capabilityId || !input.operation) return;
    const handler = capabilityHandlers.get(input.capabilityId);
    if (!handler) return;
    Promise.resolve()
      .then(() => handler(input.operation!, input.payload))
      .then((result) =>
        call('plugin-runtime:capabilities:respond', input.requestId, { ok: true, result })
      )
      .catch((error: unknown) =>
        call('plugin-runtime:capabilities:respond', input.requestId, {
          ok: false,
          error: {
            code: 'INTERNAL',
            message: error instanceof Error ? error.message : String(error),
            retryable: false,
          },
        })
      );
  });
  const events = createPluginEvents(invoke, subscribe);
  const desktop = <T>(request: import('./desktop_instances.js').PluginDesktopRequest) =>
    call<T>('plugin-runtime:desktop:instances', request);
  return {
    desktop: {
      list: () => desktop({ op: 'list' }),
      get: (instanceId) => desktop({ op: 'get', instanceId }),
      publish: (instanceId, view) => desktop({ op: 'publish', instanceId, view }),
      refresh: (instanceId) => desktop({ op: 'refresh', instanceId }),
      onChanged: (listener) => events.on('desktop.instance', (e) => listener(e.data)),
      pin: (widgetId) => desktop({ op: 'pin', widgetId }),
      unpin: (instanceId) => desktop({ op: 'unpin', instanceId }),
      update: (instanceId, patch) => desktop({ op: 'update', instanceId, patch }),
      setBounds: (instanceId, bounds) => desktop({ op: 'update', instanceId, patch: { bounds } }),
      setAppearance: (instanceId, appearance) =>
        desktop({ op: 'update', instanceId, patch: { appearance } }),
      setVisible: (instanceId, visible) =>
        desktop({ op: 'update', instanceId, patch: { visible } }),
    },
    ssh: {
      listProfiles: () => call('plugin-runtime:ssh:profiles:list'),
      listSessions: () => call('plugin-runtime:ssh:sessions:list'),
      connect: (input) => call('plugin-runtime:ssh:sessions:connect', input),
      disconnect: (sessionId) => call('plugin-runtime:ssh:sessions:disconnect', sessionId),
      getBufferSnapshot: (sessionId) => call('plugin-runtime:ssh:sessions:buffer', sessionId),
      write: (sessionId, data) => call('plugin-runtime:ssh:sessions:write', sessionId, data),
      resize: (sessionId, rows, cols) =>
        call('plugin-runtime:ssh:sessions:resize', sessionId, rows, cols),
    },
    browser: {
      requestShare: (input) => call('plugin-runtime:browser:request-share', input),
      onHandoff: (listener) =>
        subscribe?.('plugin-runtime:browser:handoff', (record) =>
          listener(record as import('./browser.js').BrowserHandoffRecord)
        ) ?? (() => {}),
      transitionHandoff: (id, status, result) =>
        call('plugin-runtime:browser:handoff-transition', id, status, result),
      getHandoff: (id) => call('plugin-runtime:browser:handoff-get', id),
    },
    nativeCore: {
      invoke: (method, payload) => call('plugin-runtime:native-core:invoke', method, payload),
      onEvent: (listener) =>
        subscribe?.('plugin-runtime:native-core:event', (event) =>
          listener(event as { channel: string; payload?: unknown; sequence?: number })
        ) ?? (() => {}),
    },
    events,
    remoteUI: {
      onMessage: (listener) =>
        subscribe?.('plugin-runtime:remote-ui:message', (message) =>
          listener(message as import('./remote_ui.js').RemoteHostMessage)
        ) ?? (() => {}),
      send: (frame) => call('plugin-runtime:remote-ui:frame', frame),
    },
    settings: {
      get: (key, scope) => call('plugin-runtime:settings:get', key, scope),
      list: (scope) => call('plugin-runtime:settings:list', scope),
      set: (key, value, scope) => call('plugin-runtime:settings:set', key, value, scope),
      reset: (key, scope) => call('plugin-runtime:settings:reset', key, scope),
      onChanged: (listener) => events.on('settings.changed', (event) => listener(event.data)),
    },
    i18n: {
      getLocale: () => call('plugin-runtime:i18n:locale'),
      onLocaleChanged: (listener) =>
        subscribe?.('plugin-runtime:i18n:changed', (locale) => {
          if (typeof locale === 'string') listener(locale);
        }) ?? (() => {}),
    },
    widgets: {
      refresh: (widgetId, instanceId) =>
        instanceId === undefined
          ? call('plugin-runtime:widgets:refresh', widgetId)
          : call('plugin-runtime:widgets:refresh', widgetId, instanceId),
    },
    getContext: () => call('plugin-runtime:get-context'),
    lifecycle: { ready: () => call('plugin-runtime:worker:ready') },
    knowledgeEditor: {
      getDocumentContext: () => call('plugin-runtime:knowledge-editor:get-context'),
      getAssetMetadata: () => call('plugin-runtime:knowledge-editor:get-asset-metadata'),
      readWorkingAsset: () => call('plugin-runtime:knowledge-editor:read-working-asset'),
      saveWorkingAsset: (input) =>
        call('plugin-runtime:knowledge-editor:save-working-asset', input),
      saveDerivedContent: (input) =>
        call('plugin-runtime:knowledge-editor:save-derived-content', input),
      exportFile: (input) => call('plugin-runtime:knowledge-editor:export-file', input),
      setDirty: (dirty) => call('plugin-runtime:knowledge-editor:set-dirty', dirty),
      setReady: (input) => call('plugin-runtime:knowledge-editor:set-ready', input),
      onLibraryImport: (listener) =>
        subscribe?.('plugin-runtime:knowledge-editor:library-import', (payload) => {
          const value = payload as { libraryUrl?: unknown };
          if (typeof value?.libraryUrl !== 'string') return;
          try {
            const url = new URL(value.libraryUrl);
            if (
              url.protocol === 'https:' &&
              url.hostname === 'libraries.excalidraw.com' &&
              url.pathname.startsWith('/libraries/') &&
              !url.username &&
              !url.password
            )
              listener(url.toString());
          } catch {
            return;
          }
        }) ?? (() => undefined),
      getSessionState: () => call('plugin-runtime:knowledge-editor:get-state'),
      requestClose: () => call('plugin-runtime:knowledge-editor:request-close'),
      forceClose: () => call('plugin-runtime:knowledge-editor:force-close'),
      forSession: (editorSessionToken) => {
        const scoped = <T>(operation: string, ...args: unknown[]) =>
          call<T>(
            'plugin-runtime:knowledge-editor:scoped:' + operation,
            editorSessionToken,
            ...args
          );
        return {
          getDocumentContext: () => scoped('get-context'),
          getAssetMetadata: () => scoped('get-asset-metadata'),
          readWorkingAsset: () => scoped('read-working-asset'),
          saveWorkingAsset: (input: Parameters<KnowledgeEditorHostApi['saveWorkingAsset']>[0]) =>
            scoped('save-working-asset', input),
          saveDerivedContent: (
            input: Parameters<KnowledgeEditorHostApi['saveDerivedContent']>[0]
          ) => scoped('save-derived-content', input),
          exportFile: (input: Parameters<KnowledgeEditorHostApi['exportFile']>[0]) =>
            scoped('export-file', input),
          setDirty: (dirty: boolean) => scoped('set-dirty', dirty),
          setReady: (input: Parameters<KnowledgeEditorHostApi['setReady']>[0]) =>
            scoped('set-ready', input),
          onLibraryImport: (listener: (libraryUrl: string) => void) =>
            subscribe?.('plugin-runtime:knowledge-editor:library-import', (payload) => {
              const value = payload as { libraryUrl?: unknown; editorSessionToken?: unknown };
              if (
                value?.editorSessionToken === editorSessionToken &&
                typeof value.libraryUrl === 'string'
              )
                listener(value.libraryUrl);
            }) ?? (() => undefined),
          getSessionState: () => scoped('get-state'),
          requestClose: () => scoped('request-close'),
          forceClose: () => scoped('force-close'),
        };
      },
    },
    knowledge: {
      listLibraries: () => call('plugin-runtime:knowledge:list-libraries'),
      listSpaces: (libraryHandle) => call('plugin-runtime:knowledge:list-spaces', libraryHandle),
      listNodes: (input) => call('plugin-runtime:knowledge:list-nodes', input),
      search: (input) => call('plugin-runtime:knowledge:search', input),
      readPage: (handle) => call('plugin-runtime:knowledge:read-page', handle),
      createPage: (input) => call('plugin-runtime:knowledge:create-page', input),
      updatePage: (handle, input) => call('plugin-runtime:knowledge:update-page', handle, input),
      deletePage: (handle) => call('plugin-runtime:knowledge:delete-page', handle),
      deleteNode: (handle) => call('plugin-runtime:knowledge:delete-node', handle),
    },
    todo: {
      listLists: () => call('plugin-runtime:todo:list-lists'),
      search: (input) => call('plugin-runtime:todo:search', input),
      read: (handle) => call('plugin-runtime:todo:read', handle),
      create: (input) => call('plugin-runtime:todo:create', input),
      update: (handle, input) => call('plugin-runtime:todo:update', handle, input),
      complete: (handle) => call('plugin-runtime:todo:complete', handle),
      delete: (handle) => call('plugin-runtime:todo:delete', handle),
    },
    models: {
      listPython: () => call('plugin-runtime:models:list-python'),
      installMiniforge: () => call('plugin-runtime:models:install-miniforge'),
      createEnvironment: (baseId) => call('plugin-runtime:models:create-environment', baseId),
      checkDependencies: (device) => call('plugin-runtime:models:check-dependencies', device),
      installDependencies: (device, profileId) =>
        profileId === undefined
          ? call('plugin-runtime:models:install-dependencies', device)
          : call('plugin-runtime:models:install-dependencies', device, profileId),
      getEnvironmentSnapshot: () => call('plugin-runtime:models:environments:list'),
      importEnvironment: () => call('plugin-runtime:models:environments:import'),
      createManagedEnvironment: (input) => call('plugin-runtime:models:environments:create', input),
      selectEnvironment: (id) => call('plugin-runtime:models:environments:select', id),
      clearActiveEnvironment: () => call('plugin-runtime:models:environments:clear-active'),
      removeEnvironment: (id) => call('plugin-runtime:models:environments:remove', id),
      listPackages: (id, manager) => call('plugin-runtime:models:packages:list', id, manager),
      changePackages: (input) => call('plugin-runtime:models:packages:change', input),
      checkPackages: (id, manager) => call('plugin-runtime:models:packages:check', id, manager),
      exportPackages: (id, manager) => call('plugin-runtime:models:packages:export', id, manager),
      inspectRuntime: (id) => call('plugin-runtime:models:inspect', id),
      getDependencyProfiles: () => call('plugin-runtime:models:profiles'),
      pickFile: (kind) => call('plugin-runtime:models:pick-file', kind),
      startInference: (input) => call('plugin-runtime:models:start-inference', input),
      cancel: (jobId) => call('plugin-runtime:models:cancel', jobId),
    },
    workspace: { getCurrent: () => call('plugin-runtime:workspace:get-current') },
    data: {
      getCapabilities: () => call('plugin-runtime:data:get-capabilities'),
      listUsers: (offset, limit) => call('plugin-runtime:data:list-users', offset, limit),
      listProjects: (offset, limit) => call('plugin-runtime:data:list-projects', offset, limit),
    },
    storage: {
      get: (key) => call('plugin-runtime:storage:get', key),
      delete: (key) => call('plugin-runtime:storage:delete', key),
      keys: (prefix) => call('plugin-runtime:storage:keys', prefix),
      batch: (operations) => call('plugin-runtime:storage:batch', operations),
      set: (key, value) => call('plugin-runtime:storage:set', key, value),
    },
    navigation: {
      openRoute: (route) => call('plugin-runtime:navigation:open-route', route),
      openPage: (pageId, pageTarget) =>
        call('plugin-runtime:navigation:open-page', pageId, pageTarget),
    },
    commands: {
      execute: (commandId, payload) => call('plugin-runtime:commands:execute', commandId, payload),
      register: async (commandId, handler) => {
        if (handler) commandHandlers.set(commandId, handler);
        await call('plugin-runtime:commands:register', commandId);
      },
    },
    ui: {
      getPages: () => call('plugin-runtime:ui:get-pages'),
      getTheme: () => call<PluginThemeDescriptor>('plugin-runtime:ui:get-theme'),
      onThemeChanged: (listener) =>
        subscribe?.('plugin-runtime:ui:theme-changed', (payload) =>
          listener(payload as PluginThemeDescriptor)
        ) ?? (() => undefined),
    },
    system: {
      getCapabilities: () => call('plugin-runtime:system:get-capabilities'),
      getResourceUsage: () => call('plugin-runtime:system:get-resource-usage'),
      requestClipboardText: () => call('plugin-runtime:system:request-clipboard-text'),
      writeClipboardText: (text) => call('plugin-runtime:system:write-clipboard-text', text),
      showNotification: (payload) => call('plugin-runtime:system:show-notification', payload),
      showInAppNotification: (payload) =>
        call('plugin-runtime:system:show-in-app-notification', payload),
      openExternal: (url) => call('plugin-runtime:system:open-external', url),
    },
    logger: {
      info: (message, meta) => call('plugin-runtime:logger:info', message, meta),
      error: (message, meta) => call('plugin-runtime:logger:error', message, meta),
    },
    network: { fetch: (input) => call('plugin-runtime:network:fetch', input) },
    autoHotkey: {
      getStatus: () => call('plugin-runtime:autohotkey:status'),
      pickInterpreter: () => call('plugin-runtime:autohotkey:pick-interpreter'),
      start: (input) => call('plugin-runtime:autohotkey:start', input),
      stop: (scriptId) => call('plugin-runtime:autohotkey:stop', scriptId),
    },
    process: {
      ensureService: (id) => call('plugin-runtime:process:ensure-service', id),
      stopService: (id) => call('plugin-runtime:process:stop-service', id),
      getStatus: (executableId) => call('plugin-runtime:process:status', executableId),
      pickExecutable: (executableId) =>
        call('plugin-runtime:process:pick-executable', executableId),
      run: (input) => call('plugin-runtime:process:run', input),
      stop: () => call('plugin-runtime:process:stop'),
    },
    files: {
      watch: (grantId) => call('plugin-runtime:files:watch', grantId),
      unwatch: (grantId) => call('plugin-runtime:files:unwatch', grantId),
      createDataGrant: (accessMode) => call('plugin-runtime:files:create-data-grant', accessMode),
      pickDirectoryGrant: (accessMode) =>
        call('plugin-runtime:files:pick-directory-grant', accessMode),
      revoke: (grantId) => call('plugin-runtime:files:revoke', grantId),
      read: (grantId, targetPath) => call('plugin-runtime:files:read', grantId, targetPath),
      write: (grantId, targetPath, bytesBase64) =>
        call('plugin-runtime:files:write', grantId, targetPath, bytesBase64),
    },
    downloads: { direct: (input) => call('plugin-runtime:downloads:direct', input) },
    jobs: {
      create: (kind, input, parentJobId) =>
        call('plugin-runtime:jobs:create', kind, input, parentJobId),
      list: () => call('plugin-runtime:jobs:list'),
      get: (id) => call('plugin-runtime:jobs:get', id),
      update: (id, input) => call('plugin-runtime:jobs:update', id, input),
      cancel: (id) => call('plugin-runtime:jobs:cancel', id),
      retry: (sourceId) => call('plugin-runtime:jobs:retry', sourceId),
      onEvent: (listener) =>
        subscribe?.('plugin-runtime:jobs:event', (payload) =>
          listener(payload as import('./contracts').JobRecord)
        ) ?? (() => undefined),
    },
    capabilities: {
      discover: (query) => call('plugin-runtime:capabilities:discover', query),
      setDefaultProvider: (id, provider) =>
        call('plugin-runtime:capabilities:default', id, provider),
      readGrant: (handle, offset, length) =>
        call('plugin-runtime:capabilities:read-grant', handle, offset, length),
      onAvailabilityChanged: (listener) =>
        subscribe?.('plugin-runtime:capabilities:changed', (data) =>
          listener(data as import('./capability_contract.js').PluginCapabilityAvailability)
        ) ?? (() => {}),
      register: async (capabilityId, handler) => {
        capabilityHandlers.set(capabilityId, handler);
        try {
          await call('plugin-runtime:capabilities:register', capabilityId);
        } catch (error) {
          capabilityHandlers.delete(capabilityId);
          throw error;
        }
      },
      list: () => call('plugin-runtime:capabilities:list'),
      resolveByUrl: (url) => call('plugin-runtime:capabilities:resolve-by-url', url),
      invoke: (input) => call('plugin-runtime:capabilities:invoke', input),
    },
    media: {
      ...createPlaybackApi(invoke, subscribe),
      probe: (grantId, targetPath) => call('plugin-runtime:media:probe', grantId, targetPath),
      transcode: (input) => call('plugin-runtime:media:transcode', input),
      preview: (url, mimeType, headers, credential) =>
        call('plugin-runtime:media:preview', url, mimeType, headers, credential),
      writeTags: (grantId, targetPath, tags) =>
        call('plugin-runtime:media:write-tags', grantId, targetPath, tags),
    },
    music: {
      sources: createMusicSourceApi(invoke, subscribe),
    },
    android: {
      devices: {
        list: () => call('plugin-runtime:android:devices:list'),
        onChanged: (listener) =>
          subscribe?.('plugin-runtime:android:devices:changed', (payload) =>
            listener(payload as import('./contracts').AndroidDeviceEvent)
          ) ?? (() => undefined),
      },
      sessions: {
        list: () => call('plugin-runtime:android:sessions:list'),
        startMirror: (input) => call('plugin-runtime:android:sessions:start-mirror', input),
        startAudio: (input) => call('plugin-runtime:android:sessions:start-audio', input),
        startOtg: (input) => call('plugin-runtime:android:sessions:start-otg', input),
        stop: (sessionId) => call('plugin-runtime:android:sessions:stop', sessionId),
        onEvent: (listener) =>
          subscribe?.('plugin-runtime:android:sessions:event', (payload) =>
            listener(payload as import('./contracts').AndroidSessionEvent)
          ) ?? (() => undefined),
      },
      fastboot: {
        list: () => call('plugin-runtime:android:fastboot:list'),
        getVars: (deviceSerial, names) =>
          call('plugin-runtime:android:fastboot:get-vars', deviceSerial, names),
        reboot: (deviceSerial, target) =>
          call('plugin-runtime:android:fastboot:reboot', deviceSerial, target),
      },
    },
    ftp: {
      listProfiles: () => call('plugin-runtime:ftp:profiles:list'),
      listSessions: () => call('plugin-runtime:ftp:sessions:list'),
      connect: (profileId) => call('plugin-runtime:ftp:sessions:connect', profileId),
      disconnect: (sessionId) => call('plugin-runtime:ftp:sessions:disconnect', sessionId),
      listRemoteDirectory: (sessionId, remotePath) =>
        call('plugin-runtime:ftp:directories:list', sessionId, remotePath),
      transfer: (input) => call('plugin-runtime:ftp:transfer', input),
    },
    secrets: {
      get: (key) => call('plugin-runtime:secrets:get', key),
      set: (key, value) => call('plugin-runtime:secrets:set', key, value),
      delete: (key) => call('plugin-runtime:secrets:delete', key),
    },
  };
}
