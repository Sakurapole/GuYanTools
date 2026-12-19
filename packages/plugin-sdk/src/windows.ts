export interface PluginWindowContribution {
  id: string;
  title: string;
  pageId: string;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
}

function validDimension(value: unknown) {
  return (
    value === undefined ||
    (typeof value === 'number' && Number.isInteger(value) && value >= 240 && value <= 4096)
  );
}

export function validatePluginWindowContributions(
  windows: unknown,
  pageIds: ReadonlySet<string>,
  permissions?: readonly string[]
): asserts windows is PluginWindowContribution[] | undefined {
  if (windows === undefined) return;
  if (!Array.isArray(windows) || windows.length > 32)
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: windows must be an array');
  if (!Array.isArray(permissions) || !permissions.includes('ui.contribute'))
    throw new Error('PLUGIN_PERMISSION_INVALID: windows require ui.contribute');
  const ids = new Set<string>();
  for (const window of windows as PluginWindowContribution[]) {
    const invalid = (field: string): never => {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: windows.' + window?.id + ' invalid ' + field);
    };
    if (
      !window ||
      typeof window.id !== 'string' ||
      !/^[a-z0-9][a-z0-9.-]*$/.test(window.id) ||
      ids.has(window.id)
    )
      invalid('id');
    ids.add(window.id);
    if (typeof window.title !== 'string' || !window.title.trim()) invalid('title');
    if (typeof window.pageId !== 'string' || !window.pageId.trim() || !pageIds.has(window.pageId))
      invalid('pageId');
    for (const field of ['width', 'height', 'minWidth', 'minHeight'] as const) {
      if (!validDimension(window[field])) invalid(field);
    }
    const width = window.width ?? 1120;
    const height = window.height ?? 760;
    const minWidth = window.minWidth ?? 720;
    const minHeight = window.minHeight ?? 520;
    if (minWidth > width || minHeight > height) invalid('bounds');
  }
}
