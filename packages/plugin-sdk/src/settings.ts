export interface PluginSettingScope {
  kind: 'global' | 'workspace' | 'widget';
  instanceId?: string;
}

export interface PluginSettingSchema {
  type: 'string' | 'number' | 'boolean' | 'select';
  title: string;
  description?: string;
  default?: string | number | boolean;
  options?: Array<{ label: string; value: string | number }>;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isPluginSettingValue(
  schema: PluginSettingSchema,
  value: unknown
): value is string | number | boolean {
  switch (schema.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (schema.minimum === undefined || value >= schema.minimum) &&
        (schema.maximum === undefined || value <= schema.maximum)
      );
    case 'string': {
      if (typeof value !== 'string') return false;
      if (schema.minLength === undefined && schema.maxLength === undefined) return true;
      const length = Array.from(value).length;
      return (
        (schema.minLength === undefined || length >= schema.minLength) &&
        (schema.maxLength === undefined || length <= schema.maxLength)
      );
    }
    case 'select':
      return (
        (typeof value === 'string' || Number.isFinite(value)) &&
        !!schema.options?.some((option) => option.value === value)
      );
    default:
      return false;
  }
}

export function validatePluginSettingValue(
  schema: PluginSettingSchema,
  value: unknown
): asserts value is string | number | boolean {
  if (!isPluginSettingValue(schema, value)) throw new Error('PLUGIN_SETTING_INVALID');
}

/** The manifest, CLI and host must agree on the type of every default and option. */
export function validatePluginSettings(
  input: unknown
): asserts input is Record<string, PluginSettingSchema> | undefined {
  if (input === undefined) return;
  if (!isRecord(input)) throw new Error('PLUGIN_SETTINGS_INVALID: expected a schema map');
  for (const [key, field] of Object.entries(input)) {
    const invalid = (part: string): never => {
      throw new Error('PLUGIN_SETTINGS_INVALID: settings.' + key + ' invalid ' + part);
    };
    if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(key) || Object.hasOwn(Object.prototype, key))
      invalid('key');
    if (!isRecord(field) || !hasText(field.title)) invalid('definition or title');
    const schema = field as PluginSettingSchema;
    if (!['string', 'number', 'boolean', 'select'].includes(schema.type)) invalid('type');
    if (schema.description !== undefined && typeof schema.description !== 'string')
      invalid('description');
    const { minimum, maximum, minLength, maxLength, options } = schema;
    for (const n of [minimum, maximum]) {
      if (n !== undefined && (schema.type !== 'number' || !Number.isFinite(n)))
        invalid('number bound');
    }
    for (const n of [minLength, maxLength]) {
      if (n !== undefined && (schema.type !== 'string' || !Number.isSafeInteger(n) || n < 0))
        invalid('length bound');
    }
    if (
      (minimum !== undefined && maximum !== undefined && minimum > maximum) ||
      (minLength !== undefined && maxLength !== undefined && minLength > maxLength)
    )
      invalid('range');
    if (schema.type === 'select') {
      if (!Array.isArray(options) || !options.length) invalid('options');
      const seen = new Set<string | number>();
      for (const option of options ?? []) {
        if (
          !isRecord(option) ||
          !hasText(option.label) ||
          (typeof option.value !== 'string' && !Number.isFinite(option.value)) ||
          seen.has(option.value)
        )
          invalid('option');
        seen.add(option.value);
      }
    } else if (options !== undefined) invalid('options');
    if (schema.default !== undefined && !isPluginSettingValue(schema, schema.default))
      invalid('default');
  }
}
