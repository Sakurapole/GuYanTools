import { describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';
const { fromPartitionMock, browserWindowMock, childContents } = vi.hoisted(() => ({
  fromPartitionMock: vi.fn(),
  browserWindowMock: vi.fn(function () {
    return { webContents: childContents };
  }),
  childContents: { setWindowOpenHandler: vi.fn(), on: vi.fn(), send: vi.fn(), isDestroyed: () => false },
}));
vi.mock('electron', () => ({
  BrowserWindow: browserWindowMock,
  session: { fromPartition: fromPartitionMock },
}));
import {
  getSandboxedPluginWebPreferences,
  isAllowedPluginDevUrl,
  isAllowedPluginResourceUrl,
  getExcalidrawLibraryReturn,
  isAllowedDrawioEmbedResource,
  securePluginWebContents,
} from './runtime_security';
import { validatePluginManifest } from './manifest_resolver';

describe('plugin runtime security', () => {
  it('always creates third-party views with the sandbox boundary', () => {
    const preferences = getSandboxedPluginWebPreferences(
      'preload.js',
      'guyantools.example',
      'page'
    );
    expect(preferences).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
    });
  });

  it('does not allow trusted or host runtime manifests into the market path', () => {
    const base = {
      schemaVersion: '1.0',
      id: 'guyantools.example',
      name: 'example',
      displayName: 'Example',
      version: '1.0.0',
      description: '',
      pluginApiVersion: '1.0.0',
      hostVersionRange: '>=1.0.0',
      runtime: 'ui',
      entry: { ui: 'index.html' },
      permissions: [] as string[],
      capabilities: [] as object[],
      contributes: {},
    };
    expect(() => validatePluginManifest({ ...base, trustLevel: 'trusted' })).toThrow(
      'PLUGIN_TRUST_UNSUPPORTED'
    );
    expect(() =>
      validatePluginManifest({ ...base, trustLevel: 'sandboxed', runtime: 'host' })
    ).toThrow('PLUGIN_RUNTIME_INVALID');
  });

  it('allows dev URLs only for an active matching session', () => {
    const session = {
      pluginId: 'guyantools.example',
      rootPath: 'C:/plugins/example',
      uiUrl: 'http://127.0.0.1:5173/index.html',
      host: '127.0.0.1' as const,
      port: 5173,
      sessionToken: 'a'.repeat(32),
      startedAt: new Date().toISOString(),
    };
    expect(isAllowedPluginDevUrl(session.uiUrl, session)).toBe(true);
    expect(isAllowedPluginDevUrl(session.uiUrl, null)).toBe(false);
    expect(isAllowedPluginDevUrl('http://127.0.0.1:5174/index.html', session)).toBe(false);
  });

  it('restricts plugin resources to its own directory or active development origin', () => {
    const root = process.platform === 'win32' ? 'C:\\plugins\\example' : '/plugins/example';
    const ownFile =
      process.platform === 'win32'
        ? 'file:///C:/plugins/example/dist/worker.js'
        : 'file:///plugins/example/dist/worker.js';
    const outsideFile =
      process.platform === 'win32'
        ? 'file:///C:/plugins/other/private.js'
        : 'file:///plugins/other/private.js';
    expect(isAllowedPluginResourceUrl(ownFile, root, null)).toBe(true);
    expect(isAllowedPluginResourceUrl(outsideFile, root, null)).toBe(false);
    expect(isAllowedPluginResourceUrl('https://example.com/payload.js', root, null)).toBe(false);
  });
});

describe('plugin session DevTools requests', () => {
  function setup() {
    let request: (
      details: Electron.OnBeforeRequestListenerDetails,
      callback: (response: Electron.CallbackResponse) => void
    ) => void;
    const session = {
      webRequest: {
        onBeforeRequest: vi.fn((listener) => {
          request = listener;
        }),
      },
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      on: vi.fn(),
    };
    const plugin = {
      id: 10,
      session,
      devToolsWebContents: null as WebContents | null,
      getType: () => 'window',
      isDestroyed: () => false,
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      send: vi.fn(),
    };
    const devtools = { id: 11, session, getType: () => 'remote', isDestroyed: () => false };
    securePluginWebContents(plugin as unknown as WebContents, 'C:/plugins/example', null);
    function blocked(url: string, sender?: unknown, senderId?: number) {
      const callback = vi.fn();
      request(
        {
          url,
          webContents: sender,
          webContentsId: senderId,
        } as Electron.OnBeforeRequestListenerDetails,
        callback
      );
      return callback.mock.calls[0][0].cancel;
    }
    return { blocked, plugin, devtools };
  }
  it('allows the Chromium inspector bootstrap before devToolsWebContents is assigned', () => {
    const { blocked, devtools } = setup();
    expect(
      blocked(
        'devtools://devtools/bundled/devtools_app.html?remoteBase=https://example.com',
        devtools,
        11
      )
    ).toBe(false);
    expect(
      blocked('devtools://devtools/bundled/entrypoints/devtools_app/devtools_app.js', devtools, 11)
    ).toBe(false);
    expect(blocked('devtools://theme/colors.css?sets=ui,chrome', devtools, 11)).toBe(false);
  });
  it('does not allow a plugin page to access the same internal inspector resources', () => {
    const { blocked, plugin } = setup();
    expect(blocked('devtools://devtools/bundled/devtools_app.html', plugin, 10)).toBe(true);
    expect(blocked('devtools://theme/colors.css', plugin, 10)).toBe(true);
  });
  it('rejects mismatched identities, destroyed inspectors and other sessions', () => {
    const { blocked, devtools } = setup();
    const url = 'devtools://devtools/bundled/devtools_app.html';
    expect(blocked(url, devtools, 10)).toBe(true);
    expect(blocked(url, { ...devtools, session: {} }, 11)).toBe(true);
    expect(blocked(url, { ...devtools, isDestroyed: () => true }, 11)).toBe(true);
    expect(blocked(url)).toBe(true);
  });
  it('does not extend the exception to network, outside files or other internal protocols', () => {
    const { blocked, devtools, plugin } = setup();
    for (const url of [
      'https://example.com/payload.js',
      'devtools://other/bundled/a.js',
      'devtools://devtools/remote/a.js',
      'devtools://theme/other.css',
      'chrome://settings',
      'file:///C:/private.js',
    ]) {
      expect(blocked(url, devtools, 11)).toBe(true);
      expect(blocked(url, plugin, 10)).toBe(true);
    }
  });
});

describe('Excalidraw library browser popup', () => {
  it('opens only the named library site in an isolated, network-restricted sandbox', () => {
    const popupSession = {
      webRequest: { onBeforeRequest: vi.fn(), onHeadersReceived: vi.fn() },
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      on: vi.fn(),
    };
    fromPartitionMock.mockReturnValue(popupSession);
    const pluginSession = {
      webRequest: { onBeforeRequest: vi.fn() },
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      on: vi.fn(),
    };
    const plugin = {
      id: 10,
      session: pluginSession,
      devToolsWebContents: null as WebContents | null,
      getType: () => 'window',
      isDestroyed: () => false,
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      send: vi.fn(),
    };

    securePluginWebContents(
      plugin as unknown as WebContents,
      'C:/plugins/example',
      null,
      {
        allowExcalidrawLibraryBrowser: true,
        excalidrawLibraryEntryPath: 'C:/plugins/example/dist/index.html',
      }
    );

    const handler = plugin.setWindowOpenHandler.mock.calls[0][0];
    const hostRequestFilter = pluginSession.webRequest.onBeforeRequest.mock.calls[0][0];
    const checkHostRequest = (url: string) => {
      const callback = vi.fn();
      hostRequestFilter({ url } as Electron.OnBeforeRequestListenerDetails, callback);
      return callback.mock.calls[0][0].cancel;
    };
    expect(checkHostRequest('https://libraries.excalidraw.com/')).toBe(false);
    expect(checkHostRequest('https://example.com/payload.js')).toBe(true);
    const allowed = handler({
      url: 'https://libraries.excalidraw.com/?theme=light&token=123',
      frameName: '_excalidraw_libraries',
    });
    expect(allowed.action).toBe('allow');
    expect(fromPartitionMock).toHaveBeenCalledOnce();
    expect(allowed.createWindow).toBeTypeOf('function');
    const childWebContents = allowed.createWindow({
      webPreferences: { preload: 'plugin-preload.js', partition: 'plugin-session' },
    } as Electron.BrowserWindowConstructorOptions);
    expect(childWebContents).toBe(childContents);
    const windowOptions = (browserWindowMock.mock.calls as unknown as Array<
      [Electron.BrowserWindowConstructorOptions]
    >)[0][0];
    expect(windowOptions.webPreferences).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
    });
    expect(windowOptions.webPreferences.partition).not.toBe('plugin-session');
    expect(windowOptions.webPreferences.preload).toBeUndefined();
    expect(childContents.setWindowOpenHandler).toHaveBeenCalledOnce();
    const returnHandler = childContents.setWindowOpenHandler.mock.calls[0][0];
    const returnUrl = 'file:///C:/plugins/example/dist/index.html#addLibrary=https%3A%2F%2Flibraries.excalidraw.com%2Flibraries%2Fdemo.excalidrawlib&token=123';
    const popupRequestFilter = popupSession.webRequest.onBeforeRequest.mock.calls[0][0];
    const requestResponse = (url: string) => {
      const callback = vi.fn();
      popupRequestFilter({ url } as Electron.OnBeforeRequestListenerDetails, callback);
      return callback.mock.calls[0][0];
    };
    expect(requestResponse(returnUrl).cancel).toBe(true);
    expect(plugin.send).toHaveBeenCalledWith(
      'plugin-runtime:knowledge-editor:library-import',
      { libraryUrl: 'https://libraries.excalidraw.com/libraries/demo.excalidrawlib' }
    );
    expect(returnHandler({ url: returnUrl }).action).toBe('deny');
    returnHandler({ url: returnUrl });
    expect(plugin.send).toHaveBeenCalledOnce();
    const willNavigate = plugin.on.mock.calls.find(([eventName]) => eventName === 'will-navigate')?.[1];
    const navigation = { preventDefault: vi.fn() };
    willNavigate?.(navigation, returnUrl);
    expect(navigation.preventDefault).toHaveBeenCalledOnce();

    expect(requestResponse('https://libraries.excalidraw.com/assets/app.js').cancel).toBe(false);
    expect(requestResponse('https://cdn.jsdelivr.net/npm/normalize.css/normalize.min.css').cancel).toBe(false);
    expect(requestResponse('https://cdnjs.cloudflare.com/ajax/libs/open-color/1.7.0/open-color.min.css').cancel).toBe(false);
    expect(requestResponse('https://excalidraw.com/FG_Virgil.woff2').cancel).toBe(true);
    const fontHeaderListener = popupSession.webRequest.onHeadersReceived.mock.calls[0][1];
    const fontHeaders = vi.fn();
    fontHeaderListener(
      { responseHeaders: { 'Access-Control-Allow-Origin': ['https://excalidraw.com'] } },
      fontHeaders
    );
    const libraryCsp = fontHeaders.mock.calls[0][0].responseHeaders['Content-Security-Policy'][0] as string;
    expect(libraryCsp).not.toContain('unsafe-eval');
    expect(libraryCsp).toContain("object-src 'none'");
    expect(fontHeaders.mock.calls[0][0].responseHeaders['Access-Control-Allow-Origin'])
      .toEqual(['https://excalidraw.com']);
    expect(requestResponse('https://fonts.gstatic.com/s/virgil.woff2').cancel).toBe(false);
    expect(requestResponse('https://www.googletagmanager.com/gtag/js').cancel).toBe(true);
    expect(requestResponse('https://us-central1-excalidraw-room-persistence.cloudfunctions.net/libraries').cancel).toBe(false);
    expect(requestResponse('https://example.com/payload.js').cancel).toBe(true);

    expect(handler({
      url: 'https://libraries.excalidraw.com.evil.example/',
      frameName: '_excalidraw_libraries',
    }).action).toBe('deny');
    expect(handler({
      url: 'https://libraries.excalidraw.com/',
      frameName: 'other-window',
    }).action).toBe('deny');
    expect(handler({
      url: 'file:///C:/plugins/example/dist/index.html?token=123#addLibrary=https%3A%2F%2Flibraries.excalidraw.com%2Flibraries%2Fdemo.excalidrawlib',
      frameName: '_excalidraw_libraries',
    }).action).toBe('deny');
    expect(handler({
      url: 'file:///C:/private.html',
      frameName: '_excalidraw_libraries',
    }).action).toBe('deny');
  });
  it('validates local return destination, one-time token, and official library URL', () => {
    const valid = 'file:///C:/plugins/example/dist/index.html#addLibrary=https%3A%2F%2Flibraries.excalidraw.com%2Flibraries%2Fdemo.excalidrawlib&token=t1';
    expect(getExcalidrawLibraryReturn(valid, 'C:/plugins/example/dist/index.html', 't1'))
      .toBe('https://libraries.excalidraw.com/libraries/demo.excalidrawlib');
    expect(getExcalidrawLibraryReturn(valid, 'C:/plugins/other/index.html', 't1')).toBeNull();
    expect(getExcalidrawLibraryReturn(valid.replace('token=t1', 'token=t2'), 'C:/plugins/example/dist/index.html', 't1')).toBeNull();
    expect(getExcalidrawLibraryReturn(valid.replace('libraries.excalidraw.com', 'evil.example'), 'C:/plugins/example/dist/index.html', 't1')).toBeNull();
  });
});

describe('Draw.io embed resource allowlist', () => {
  it('allows the editor and font origins while denying lookalikes and insecure URLs', () => {
    expect(isAllowedDrawioEmbedResource('https://embed.diagrams.net/js/app.min.js')).toBe(true);
    expect(isAllowedDrawioEmbedResource('https://fonts.googleapis.com/css?family=Roboto')).toBe(true);
    expect(isAllowedDrawioEmbedResource('https://fonts.gstatic.com/font.woff2')).toBe(true);
    expect(isAllowedDrawioEmbedResource('https://diagrams.net.evil.example/app.js')).toBe(false);
    expect(isAllowedDrawioEmbedResource('http://embed.diagrams.net/app.js')).toBe(false);
    expect(isAllowedDrawioEmbedResource('https://user@embed.diagrams.net/app.js')).toBe(false);
  });
});
