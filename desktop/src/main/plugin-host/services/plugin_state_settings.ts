import {
  isPluginSettingValue,
  validatePluginSettings,
  type PluginSettingSchema,
  type PluginSettingScope,
} from '@guyantools/plugin-sdk';
import { PluginApiError } from '../plugin_api_error';
import { decodeLegacyValue, PluginStateStore, type PluginStateDatabase } from './plugin_state';
import type { WorkspaceService } from './workspace_service';

type Schema = Record<string, PluginSettingSchema>;
type Path = string[];

function checkSchema(schema: Schema, ...keys: [] | [string]) {
  try {
    validatePluginSettings(schema);
  } catch {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SETTINGS_INVALID');
  }
  const [key] = keys;
  if (!schema || (keys.length && (typeof key !== 'string' || !Object.hasOwn(schema, key)))) {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SETTING_UNKNOWN');
  }
}

function effectiveValue(
  values: Record<string, unknown>,
  path: Path,
  key: string,
  field: PluginSettingSchema
) {
  // JSON tuples keep arbitrary workspace and instance IDs unambiguous.
  for (let length = path.length; length >= 0; length--) {
    const value = values[JSON.stringify([key, ...path.slice(0, length)])];
    if (isPluginSettingValue(field, value)) return value;
  }
  const raw = values[key];
  if (typeof raw === 'string') {
    if (isPluginSettingValue(field, raw)) return raw;
    const parsed = decodeLegacyValue(raw);
    if (isPluginSettingValue(field, parsed)) return parsed;
  }
  return field.default;
}

export class PluginSettingsService {
  private readonly store: PluginStateStore;
  constructor(
    getDatabase: () => PluginStateDatabase,
    private readonly workspace: WorkspaceService
  ) {
    this.store = new PluginStateStore(getDatabase, 'settings');
  }

  private async access<T>(
    pluginId: string,
    scope: PluginSettingScope = { kind: 'global' },
    write: boolean,
    apply: (values: Record<string, unknown>, path: Path) => T
  ): Promise<T> {
    const kind = scope?.kind;
    const instanceId = scope?.instanceId;
    if (
      !scope ||
      typeof scope !== 'object' ||
      Array.isArray(scope) ||
      Object.keys(scope).some((k) => k !== 'kind' && k !== 'instanceId') ||
      !['global', 'workspace', 'widget'].includes(kind) ||
      (kind === 'widget'
        ? typeof instanceId !== 'string' || !instanceId.trim()
        : instanceId !== undefined)
    ) {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SETTING_SCOPE_INVALID');
    }
    if (kind === 'global') return this.store.access(pluginId, write, (values) => apply(values, []));
    const { workspaceKey } = await this.workspace.getCurrentWorkspace();
    return this.store.access(pluginId, write, async (values) => {
      // Check ownership after the queue and migration, before returning or changing any data.
      if (instanceId !== undefined)
        await this.workspace.requireWidgetOwner(workspaceKey, pluginId, instanceId);
      await this.workspace.requireActive(workspaceKey);
      return apply(values, instanceId === undefined ? [workspaceKey] : [workspaceKey, instanceId]);
    });
  }

  async get(pluginId: string, schema: Schema, key: string, scope?: PluginSettingScope) {
    checkSchema(schema, key);
    return this.access(pluginId, scope, false, (values, path) =>
      effectiveValue(values, path, key, schema[key])
    );
  }

  async list(pluginId: string, schema: Schema, scope?: PluginSettingScope) {
    checkSchema(schema);
    return this.access(pluginId, scope, false, (values, path) =>
      Object.fromEntries(
        Object.entries(schema).map(([key, field]) => [
          key,
          effectiveValue(values, path, key, field),
        ])
      )
    );
  }

  async set(
    pluginId: string,
    schema: Schema,
    key: string,
    value: unknown,
    scope?: PluginSettingScope
  ) {
    checkSchema(schema, key);
    if (!isPluginSettingValue(schema[key], value))
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SETTING_INVALID');
    await this.update(pluginId, key, value, scope);
  }

  async reset(pluginId: string, schema: Schema, key: string, scope?: PluginSettingScope) {
    checkSchema(schema, key);
    await this.update(pluginId, key, undefined, scope);
  }

  private async update(pluginId: string, key: string, value: unknown, scope?: PluginSettingScope) {
    await this.access(pluginId, scope, true, (values, path) => {
      const address = JSON.stringify([key, ...path]);
      if (!path.length) delete values[key]; // Legacy global override must stay reset on restart.
      if (value === undefined) delete values[address];
      else values[address] = value;
    });
  }
}
