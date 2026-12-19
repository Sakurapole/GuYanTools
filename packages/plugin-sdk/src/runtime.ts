import { createPlaybackApi } from './media_playback.js';
import { createPluginEvents } from './event_client.js';
import { createCommandTransport } from './command_transport.js';
import type { PluginRuntimeApi, PluginThemeDescriptor } from './contracts';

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
  return {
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
        call('plugin-runtime:widgets:refresh', widgetId, instanceId),
    },
    getContext: () => call('plugin-runtime:get-context'),
    lifecycle: { ready: () => call('plugin-runtime:worker:ready') },
    knowledgeEditor: {
      getDocumentContext: () => call('plugin-runtime:knowledge-editor:get-context'),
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
    navigation: { openRoute: (route) => call('plugin-runtime:navigation:open-route', route) },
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
      requestClipboardText: () => call('plugin-runtime:system:request-clipboard-text'),
      showNotification: (payload) => call('plugin-runtime:system:show-notification', payload),
      openExternal: (url) => call('plugin-runtime:system:open-external', url),
    },
    logger: {
      info: (message, meta) => call('plugin-runtime:logger:info', message, meta),
      error: (message, meta) => call('plugin-runtime:logger:error', message, meta),
    },
    network: { fetch: (input) => call('plugin-runtime:network:fetch', input) },
    process: {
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
    secrets: {
      get: (key) => call('plugin-runtime:secrets:get', key),
      set: (key, value) => call('plugin-runtime:secrets:set', key, value),
      delete: (key) => call('plugin-runtime:secrets:delete', key),
    },
  };
}
