export interface PluginNativeUiDeclaration {
  backend: 'slint' | 'wgpu' | 'gpui';
  protocolVersion: number;
  tokensVersion: string;
  entry: Record<string, string>;
  publicHttpsEndpoints?: string[];
  windows: Array<{
    id: string;
    role: 'desktop-widget' | 'overlay' | 'tool-window';
    alwaysOnTop?: boolean;
    frameless?: boolean;
    transparent?: boolean;
    clickThrough?: boolean;
    persistBounds?: boolean;
  }>;
}

export function isNativeEntryPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !/[\x00-\x1f:?*"<>|]/.test(value) &&
    value.split(/[\\/]/).every((part) => !!part && !part.endsWith('.') && !part.endsWith(' '))
  );
}

function isHttpsEndpoint(endpoint: unknown) {
  if (typeof endpoint !== 'string' || !/^https:\/\/[^\s]+$/.test(endpoint)) return false;
  try {
    const url = new URL(endpoint);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

function fail(code: string, message: string): never {
  throw new Error(code + ': ' + message);
}

export function validateNativeUi(
  nativeUi: PluginNativeUiDeclaration | undefined,
  tokensVersion = '1.0.0'
) {
  const tokenMajor =
    typeof nativeUi?.tokensVersion === 'string'
      ? Number(nativeUi.tokensVersion.split('.')[0])
      : NaN;
  const supportedTokenMajor = Number(tokensVersion.split('.')[0]);
  if (
    !nativeUi ||
    !['slint', 'wgpu', 'gpui'].includes(nativeUi.backend) ||
    nativeUi.protocolVersion !== 1 ||
    !/^\d+\.\d+\.\d+$/.test(nativeUi.tokensVersion) ||
    tokenMajor !== supportedTokenMajor ||
    !nativeUi.entry ||
    typeof nativeUi.entry !== 'object' ||
    Object.keys(nativeUi.entry).length === 0 ||
    Object.keys(nativeUi.entry).some(
      (platform) => !['win32', 'linux', 'darwin'].includes(platform)
    ) ||
    Object.values(nativeUi.entry).some(
      (entry) => typeof entry !== 'string' || !isNativeEntryPath(entry)
    )
  ) {
    fail(
      'PLUGIN_NATIVE_UI_INVALID',
      'nativeUi must declare a safe backend, protocolVersion 1 and relative platform entries'
    );
  }
  if (
    !Array.isArray(nativeUi.windows) ||
    nativeUi.windows.length === 0 ||
    new Set(nativeUi.windows.map((window) => window?.id)).size !== nativeUi.windows.length ||
    nativeUi.windows.some(
      (window) =>
        !window ||
        typeof window.id !== 'string' ||
        !/^[a-z0-9][a-z0-9.-]*$/.test(window.id) ||
        !['desktop-widget', 'overlay', 'tool-window'].includes(window.role) ||
        Object.entries(window).some(
          ([key, value]) =>
            ['alwaysOnTop', 'frameless', 'transparent', 'clickThrough', 'persistBounds'].includes(
              key
            ) && typeof value !== 'boolean'
        ) ||
        Object.values(window).some((value) => typeof value === 'string' && value.includes('..'))
    )
  ) {
    fail('PLUGIN_NATIVE_UI_INVALID', 'nativeUi.windows is invalid');
  }
  if (
    nativeUi.publicHttpsEndpoints !== undefined &&
    (!Array.isArray(nativeUi.publicHttpsEndpoints) ||
      nativeUi.publicHttpsEndpoints.length > 32 ||
      nativeUi.publicHttpsEndpoints.some((endpoint) => !isHttpsEndpoint(endpoint)))
  ) {
    fail('PLUGIN_NATIVE_UI_INVALID', 'nativeUi.publicHttpsEndpoints is invalid');
  }
}
