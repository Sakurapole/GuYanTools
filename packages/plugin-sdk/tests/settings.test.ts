import { describe, expect, it } from 'vitest';
import {
  validatePluginSettings,
  validatePluginSettingValue,
  type PluginSettingSchema,
} from '../src/settings';

const count: PluginSettingSchema = {
  type: 'number',
  title: 'Count',
  minimum: 0,
  maximum: 2,
  default: 0,
};
const text: PluginSettingSchema = {
  type: 'string',
  title: 'Name',
  minLength: 1,
  maxLength: 2,
  default: '😀',
};
const mode: PluginSettingSchema = {
  type: 'select',
  title: 'Mode',
  options: [
    { label: 'One', value: 1 },
    { label: 'Two', value: 'two' },
  ],
  default: 1,
};
const enabled: PluginSettingSchema = { type: 'boolean', title: 'Enabled', default: false };

describe('plugin settings schema', () => {
  it('accepts missing maps, valid defaults, inclusive bounds and Unicode lengths', () => {
    validatePluginSettings(undefined);
    validatePluginSettings({ count, 'nested.text': text, mode, enabled });
    validatePluginSettingValue(count, 2);
    validatePluginSettingValue(text, '😀a');
    validatePluginSettingValue(mode, 'two');
    validatePluginSettingValue(enabled, false);
  });
  const malformed: unknown[] = [
    null,
    [],
    { constructor: count },
    { ' bad': count },
    { bad: null },
    { bad: { ...count, type: 'unknown' } },
    { bad: { ...count, title: ' ' } },
    { bad: { ...count, default: 3 } },
    { bad: { ...count, minimum: NaN } },
    { bad: { ...count, maximum: Infinity } },
    { bad: { ...count, minimum: 3, default: undefined } },
    { bad: { ...count, maxLength: 2 } },
    { bad: { ...text, minLength: -1 } },
    { bad: { ...text, minLength: 0.1 } },
    { bad: { ...text, maxLength: 0 } },
    { bad: { ...mode, options: [] } },
    { bad: { ...mode, options: [null] } },
    {
      bad: {
        ...mode,
        options: [
          { label: '1', value: 1 },
          { label: 'other', value: 1 },
        ],
      },
    },
    { bad: { ...mode, options: [{ label: '', value: 1 }] } },
    { bad: { ...mode, default: '1' } },
    { bad: { ...enabled, default: 0 } },
    { bad: { ...enabled, options: [] } },
  ];
  it.each(malformed.map((input) => ({ input })))('rejects malformed schema %#', ({ input }) => {
    expect(() => validatePluginSettings(input)).toThrow('PLUGIN_SETTINGS_INVALID');
  });
  it.each([
    [count, NaN],
    [count, Infinity],
    [count, -1],
    [count, '1'],
    [text, ''],
    [text, 'abc'],
    [enabled, 0],
    [mode, '1'],
    [mode, false],
  ] as const)('rejects invalid value %#', (schema, value) => {
    expect(() => validatePluginSettingValue(schema, value)).toThrow('PLUGIN_SETTING_INVALID');
  });
});
