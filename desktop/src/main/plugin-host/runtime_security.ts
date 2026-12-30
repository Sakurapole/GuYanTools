import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import { BrowserWindow, session } from 'electron';
import type { WebContents } from 'electron';
import type { InstalledPluginRecord, PluginDevSession } from '@/contracts/plugin_host';

export function getSandboxedPluginWebPreferences(
  preload: string,
  pluginId: string,
  pageId: string
) {
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    webviewTag: false,
    devTools: true,
    partition: `plugin-${crypto.randomUUID()}`,
    additionalArguments: [`--guyantools-plugin-id=${pluginId}`, `--guyantools-page-id=${pageId}`],
  };
}

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

export function isAllowedPluginResourceUrl(
  value: string,
  rootPath: string,
  session: PluginDevSession | null
): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'data:' || url.protocol === 'blob:') return true;
    if (url.protocol === 'file:') {
      const target = fileURLToPath(url);
      if (!isWithin(path.resolve(rootPath), path.resolve(target))) return false;
      // An existing symlink in any parent directory must not escape the plugin root.
      if (fs.existsSync(target) && fs.existsSync(rootPath)) {
        return isWithin(fs.realpathSync(rootPath), fs.realpathSync(target));
      }
      return true;
    }
    if (session?.uiUrl && ['http:', 'ws:'].includes(url.protocol)) {
      const expected = new URL(session.uiUrl);
      return (
        url.hostname === '127.0.0.1' &&
        url.port === String(session.port) &&
        expected.hostname === url.hostname &&
        expected.port === url.port
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function isAllowedExcalidrawLibraryPopup(url: string, frameName: string): boolean {
  if (frameName !== '_excalidraw_libraries') return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'libraries.excalidraw.com' &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function isAllowedExcalidrawLibraryResource(url: string, pluginRootPath?: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:' && pluginRootPath) {
      return isAllowedPluginResourceUrl(url, pluginRootPath, null);
    }
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      (parsed.hostname === 'libraries.excalidraw.com' ||
        parsed.hostname === 'excalidraw.com' ||
        parsed.hostname === 'www.excalidraw.com' ||
        parsed.hostname === 'us-central1-excalidraw-room-persistence.cloudfunctions.net' ||
        parsed.hostname === 'cdnjs.cloudflare.com' ||
        parsed.hostname === 'cdn.jsdelivr.net' ||
        parsed.hostname === 'fonts.googleapis.com' ||
        parsed.hostname === 'fonts.gstatic.com')
    );
  } catch {
    return false;
  }
}

function createExcalidrawLibraryPopupOptions(
  pluginRootPath: string,
  pluginEntryPath: string,
  onLibraryReturn: (value: string) => boolean
): Electron.WindowOpenHandlerResponse {
  const partition = `excalidraw-library-${crypto.randomUUID()}`;
  const popupSession = session.fromPartition(partition);
  popupSession.webRequest.onBeforeRequest((details, callback) => {
    if (isExcalidrawLibraryReturnIntent(details.url, pluginEntryPath)) {
      onLibraryReturn(details.url);
      callback({ cancel: true });
      return;
    }
    if (details.url === 'https://excalidraw.com/FG_Virgil.woff2') {
      callback({ cancel: true });
      return;
    }
    callback({ cancel: !isAllowedExcalidrawLibraryResource(details.url, pluginRootPath) });
  });
  popupSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  );
  popupSession.setPermissionCheckHandler(() => false);
  popupSession.on('will-download', (event) => event.preventDefault());

  return {
    action: 'allow' as const,
    createWindow: (options) => {
      const inheritedPreferences = options.webPreferences ?? {};
      const { preload: _preload, partition: _partition, ...safePreferences } =
        inheritedPreferences;
      const popup = new BrowserWindow({
        ...options,
        title: 'Excalidraw Libraries',
        width: 1100,
        height: 800,
        minWidth: 720,
        minHeight: 560,
        autoHideMenuBar: true,
        webPreferences: {
          ...safePreferences,
          partition,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webSecurity: true,
          webviewTag: false,
        },
      });
      popup.webContents.setWindowOpenHandler(({ url }) => {
        onLibraryReturn(url);
        return { action: 'deny' };
      });
      popup.webContents.on('will-navigate', (event, url) => {
        if (
          isExcalidrawLibraryReturnIntent(url, pluginEntryPath) ||
          !isAllowedExcalidrawLibraryResource(url, pluginRootPath)
        ) {
          event.preventDefault();
          onLibraryReturn(url);
        }
      });
      popupSession.webRequest.onHeadersReceived(
        { urls: ['https://libraries.excalidraw.com/*'] },
        (details, callback) => {
          const headers = { ...(details.responseHeaders ?? {}) };
          const contentSecurityPolicy = Object.keys(headers).find(
            (key) => key.toLowerCase() === 'content-security-policy'
          );
          headers[contentSecurityPolicy ?? 'Content-Security-Policy'] = [
            "default-src 'self' https://libraries.excalidraw.com https://excalidraw.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; script-src 'self' 'unsafe-inline' https://libraries.excalidraw.com; style-src 'self' 'unsafe-inline' https://libraries.excalidraw.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; img-src 'self' data: https://libraries.excalidraw.com https://excalidraw.com; font-src 'self' data: https://excalidraw.com https://fonts.gstatic.com; connect-src 'self' https://libraries.excalidraw.com https://us-central1-excalidraw-room-persistence.cloudfunctions.net; object-src 'none'; frame-src 'none'; base-uri 'self'",
          ];
          callback({ responseHeaders: headers });
        }
      );
      return popup.webContents;
    },
  };
}

export function getExcalidrawLibraryReturn(
  value: string,
  pluginEntryPath: string,
  expectedToken: string | null
): string | null {
  if (!expectedToken) return null;
  try {
    const target = new URL(value);
    const expected = pathToFileURL(path.resolve(pluginEntryPath));
    if (target.protocol !== 'file:' || target.pathname.toLowerCase() !== expected.pathname.toLowerCase()) return null;
    const fragment = new URLSearchParams(target.hash.slice(1));
    const library = fragment.get('addLibrary');
    if (!library || fragment.get('token') !== expectedToken) return null;
    const parsedLibrary = new URL(library);
    if (
      parsedLibrary.protocol !== 'https:' ||
      parsedLibrary.hostname !== 'libraries.excalidraw.com' ||
      !parsedLibrary.pathname.startsWith('/libraries/') ||
      parsedLibrary.username || parsedLibrary.password
    ) return null;
    return parsedLibrary.toString();
  } catch {
    return null;
  }
}

export function isExcalidrawLibraryReturnIntent(value: string, pluginEntryPath: string): boolean {
  try {
    const target = new URL(value);
    const expected = pathToFileURL(path.resolve(pluginEntryPath));
    if (target.protocol !== 'file:' || target.pathname.toLowerCase() !== expected.pathname.toLowerCase()) {
      return false;
    }
    return new URLSearchParams(target.hash.slice(1)).has('addLibrary');
  } catch {
    return false;
  }
}

export function getPluginResourceRoot(
  record: InstalledPluginRecord,
  kind: 'ui' | 'worker'
): string {
  const entry = record.resolvedEntryPaths[kind];
  const relative = record.manifest.entry[kind];
  if (!entry || !relative) throw new Error(`PLUGIN_ENTRY_INVALID: entry.${kind} is missing`);
  const segments = path.normalize(relative).split(path.sep).filter(Boolean);
  let root = entry;
  for (const _segment of segments) root = path.dirname(root);
  return root;
}

function isDevToolsResourceRequest(
  details: Electron.OnBeforeRequestListenerDetails,
  pluginContents: WebContents
): boolean {
  const sender = details.webContents;
  if (
    !sender ||
    sender.isDestroyed() ||
    sender.id !== details.webContentsId ||
    sender.id === pluginContents.id ||
    sender.session !== pluginContents.session ||
    sender.getType() !== 'remote'
  )
    return false;
  // Electron's inspector shares the plugin session. Its first request arrives
  // before devToolsWebContents is assigned, so use Chromium's sender identity.
  try {
    const url = new URL(details.url);
    return (
      url.protocol === 'devtools:' &&
      ((url.hostname === 'devtools' && url.pathname.startsWith('/bundled/')) ||
        (url.hostname === 'theme' && url.pathname === '/colors.css'))
    );
  } catch {
    return false;
  }
}

export function securePluginWebContents(
  contents: WebContents,
  rootPath: string,
  pluginDevSession: PluginDevSession | null,
  options: {
    allowExcalidrawLibraryBrowser?: boolean;
    excalidrawLibraryEntryPath?: string;
    allowDrawioEmbedEditor?: boolean;
  } = {}
): void {
  const pendingExcalidrawReturns = new Map<string, (value: string) => boolean>();
  contents.session.webRequest.onBeforeRequest((details, callback) => {
    const allowExcalidrawLibraryResource =
      options.allowExcalidrawLibraryBrowser && isAllowedExcalidrawLibraryResource(details.url);
    const allowDrawioResource =
      options.allowDrawioEmbedEditor && isAllowedDrawioEmbedResource(details.url);
    callback({
      cancel:
        !isDevToolsResourceRequest(details, contents) &&
        !allowExcalidrawLibraryResource &&
        !allowDrawioResource &&
        !isAllowedPluginResourceUrl(details.url, rootPath, pluginDevSession),
    });
  });
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  );
  contents.session.setPermissionCheckHandler(() => false);
  contents.session.on('will-download', (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url, frameName }) => {
    if (
      options.allowExcalidrawLibraryBrowser &&
      options.excalidrawLibraryEntryPath &&
      isAllowedExcalidrawLibraryPopup(url, frameName)
    ) {
      const expectedToken = new URL(url).searchParams.get('token');
      if (!expectedToken) return { action: 'deny' };
      let consumed = false;
      const forwardLibrary = (value: string) => {
        if (consumed) return false;
        const libraryUrl = getExcalidrawLibraryReturn(
          value,
          options.excalidrawLibraryEntryPath!,
          expectedToken
        );
        if (!libraryUrl || contents.isDestroyed()) return false;
        consumed = true;
        pendingExcalidrawReturns.delete(expectedToken);
        contents.send('plugin-runtime:knowledge-editor:library-import', { libraryUrl });
        return true;
      };
      pendingExcalidrawReturns.set(expectedToken, forwardLibrary);
      const expireTimer = setTimeout(() => pendingExcalidrawReturns.delete(expectedToken), 120_000);
      expireTimer.unref?.();
      return createExcalidrawLibraryPopupOptions(
        rootPath,
        options.excalidrawLibraryEntryPath,
        forwardLibrary
      );
    }
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (
      options.allowExcalidrawLibraryBrowser &&
      options.excalidrawLibraryEntryPath &&
      isExcalidrawLibraryReturnIntent(url, options.excalidrawLibraryEntryPath)
    ) {
      event.preventDefault();
      const fragment = new URL(url).hash.slice(1);
      const token = new URLSearchParams(fragment).get('token');
      pendingExcalidrawReturns.get(token ?? '')?.(url);
      return;
    }
    if (!isAllowedPluginResourceUrl(url, rootPath, pluginDevSession)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

export function isAllowedDrawioEmbedResource(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && [
      'embed.diagrams.net',
      'fonts.googleapis.com',
      'fonts.gstatic.com',
    ].includes(url.hostname);
  } catch {
    return false;
  }
}

export function isAllowedPluginDevUrl(value: string, session: PluginDevSession | null): boolean {
  if (!session) return false;
  try {
    const url = new URL(value);
    const allowed = [session.uiUrl, session.workerUrl].filter((entry): entry is string =>
      Boolean(entry)
    );
    return (
      url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' &&
      url.port === String(session.port) &&
      allowed.some((entry) => new URL(entry).origin === url.origin)
    );
  } catch {
    return false;
  }
}
