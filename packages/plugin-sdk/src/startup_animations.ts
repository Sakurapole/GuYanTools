export type PluginStartupAnimationEffect = 'voxel' | 'orbit' | 'aurora';

export interface PluginStartupAnimationContribution {
  id: string;
  title: string;
  description?: string;
  /** Package-relative HTML entry that replaces the whole splash window. */
  entry?: string;
  /** Enables private project storage for playback, including legacy read-only packages. */
  editable?: boolean;
  /** Main-window Remote UI page. HTML entries are reserved for startup playback. */
  editorPageId?: string;
  effect?: PluginStartupAnimationEffect;
  primaryColor?: string;
  secondaryColor?: string;
  logo?: string;
  tagline?: string;
}

const ANIMATION_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown, maxLength = 120): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

export function validateStartupAnimationContributions(
  input: unknown,
  pluginId?: string,
  permissions?: readonly string[],
  pages: readonly { id: string; openMode?: string }[] = []
): asserts input is PluginStartupAnimationContribution[] | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input)) {
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: splashAnimations must be an array');
  }
  if (input.length > 16) {
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: splashAnimations has too many entries');
  }
  if (input.length > 0 && permissions && !permissions.includes('ui.contribute')) {
    throw new Error('PLUGIN_PERMISSION_INVALID: splashAnimations require ui.contribute');
  }

  const ids = new Set<string>();
  const editors = new Set<string>();
  for (const value of input) {
    if (!isRecord(value)) {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid splash animation');
    }
    const id = value.id;
    if (
      typeof id !== 'string' ||
      !ANIMATION_ID.test(id) ||
      ids.has(id) ||
      (pluginId !== undefined && !id.startsWith(`${pluginId}.`))
    ) {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid splash animation id');
    }
    const title = value.title;
    const effect = value.effect;
    const entry = value.entry;
    const hasEntry = typeof entry === 'string';
    const hasEffect = typeof effect === 'string';
    if (
      !isText(title) ||
      !hasEntry ||
      (hasEffect && !['voxel', 'orbit', 'aurora'].includes(effect as string)) ||
      (hasEntry && !/^\.?(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.html?$/i.test(entry as string))
    ) {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid splash animation metadata');
    }
    for (const key of ['description', 'logo', 'tagline'] as const) {
      if (value[key] !== undefined && !isText(value[key], key === 'logo' ? 80 : 160)) {
        throw new Error(`PLUGIN_CONTRIBUTION_INVALID: splashAnimations.${key} is invalid`);
      }
    }
    for (const key of ['primaryColor', 'secondaryColor'] as const) {
      if (
        value[key] !== undefined &&
        (typeof value[key] !== 'string' || !HEX_COLOR.test(value[key]))
      ) {
        throw new Error(`PLUGIN_CONTRIBUTION_INVALID: splashAnimations.${key} is invalid`);
      }
    }
    ids.add(id);
    if (value.editable !== undefined && typeof value.editable !== 'boolean') {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: splashAnimations.editable must be boolean');
    }
    if (value.editable && permissions && !permissions.includes('storage.self')) {
      throw new Error('PLUGIN_PERMISSION_INVALID: editable splash animations require storage.self');
    }
    if (value.editorPageId !== undefined) {
      const pageId = value.editorPageId;
      if (
        !value.editable ||
        typeof pageId !== 'string' ||
        !isText(pageId) ||
        editors.has(pageId) ||
        pages.filter((p) => p.id === pageId).length !== 1 ||
        !pages.some((p) => p.id === pageId && p.openMode === 'main')
      ) {
        throw new Error(
          'PLUGIN_CONTRIBUTION_INVALID: editorPageId must reference a unique main Remote UI page'
        );
      }
      editors.add(pageId);
    }
  }
}
