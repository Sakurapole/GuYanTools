import { describe, it, expect } from 'vitest';
import {
  validateCapabilityDeclarations,
  validateCapabilityDependencies,
  validateCapabilityValue,
  satisfiesCapabilityVersion,
  type PluginCapabilityDeclaration,
  type PluginCapabilitySchema,
} from '../src/capability_contract';

const schema: PluginCapabilitySchema = {
  type: 'object',
  required: ['words'],
  properties: {
    words: { type: 'array', maxItems: 2, items: { type: 'string', minLength: 1 } },
    score: { type: 'number', minimum: 0, maximum: 1 },
    lang: { type: 'string', enum: ['en', 'zh'] },
  },
  additionalProperties: false,
};
const declaration: PluginCapabilityDeclaration = {
  id: 'text.ocr',
  kind: 'image.ocr',
  operations: ['read'],
  version: '1.2.3',
  operationContracts: {
    read: {
      version: '2.0.0',
      inputSchema: { type: 'file' },
      outputSchema: schema,
      timeoutMs: 1000,
      callerPermissions: ['files.read'],
    },
  },
};
describe('capability contract', () => {
  it('accepts legacy declarations, custom namespaces, and qualified dependencies', () => {
    validateCapabilityDeclarations(
      [
        {
          id: 'source',
          kind: 'media-source',
          operations: ['resolve'],
          match: { hosts: ['example.org'] },
        },
        declaration,
      ],
      'example'
    );
    validateCapabilityDependencies([
      {
        capability: 'text.ocr',
        versionRange: '^1.2.0',
        providerPluginId: 'example',
        operation: 'read',
        optional: true,
      },
    ]);
    validateCapabilityDependencies(undefined);
  });
  it.each(['automation', 'writes', 'idempotent'] as const)(
    'validates the optional %s flag',
    (flag) => {
      const validate = (value: unknown) =>
        validateCapabilityDeclarations(
          [{ ...declaration, operationContracts: { read: { [flag]: value } } }],
          'example'
        );
      validate(true);
      validate(false);
      for (const invalid of [null, 0, 1, 'true', 'false', {}, []]) {
        expect(() => validate(invalid)).toThrow('PLUGIN_CAPABILITY_INVALID');
      }
    }
  );
  it.each(
    [
      null,
      {},
      [null],
      [declaration, declaration],
      ...[
        { id: 'bad..key' },
        { operations: [] },
        { kind: 'unknown' },
        { operations: ['read', 'read'] },
        { version: 'bad' },
        { match: { hosts: ['https://bad/'] } },
        { operationContracts: { missing: {} } },
        ...[
          { timeoutMs: -1 },
          { version: '1.x' },
          { callerPermissions: [false] },
          { inputSchema: { type: 'any' } },
          { inputSchema: { type: 'string', pattern: 'bad' } },
          { inputSchema: { type: 'integer', minimum: 4, maximum: 3 } },
          { outputSchema: { type: 'file' } },
          { inputSchema: { type: 'object', required: ['absent'] } },
          { inputSchema: { type: 'array' } },
        ].map((read) => ({ operationContracts: { read } })),
      ].map((fields) => [{ ...declaration, ...fields }]),
    ].map((value) => ({ value }))
  )('rejects invalid declaration %#', ({ value }) => {
    expect(() => validateCapabilityDeclarations(value, 'example')).toThrow(
      'PLUGIN_CAPABILITY_INVALID'
    );
  });
  it.each(
    [
      null,
      {},
      { optional: 1 },
      { providerPluginId: 'oops!' },
      { versionRange: 'foo' },
      { versionRange: '^1.0.0 ||' },
      { operation: ' ' },
    ].map((fields) => ({
      value:
        fields === null
          ? null
          : Object.keys(fields).length
            ? { capability: 'text.ocr', ...fields }
            : fields,
    }))
  )('rejects invalid dependency %#', ({ value }) => {
    expect(() => validateCapabilityDependencies([value])).toThrow('PLUGIN_DEPENDENCY_INVALID');
  });
  it.each([
    ['1.2.3', '*', true],
    ['1.2.3', '1.2.3', true],
    ['1.2.3', '1.2.x', true],
    ['1.5.0', '^1.2.3', true],
    ['2.0.0', '^1.2.3', false],
    ['0.4.0', '^0.3.1', false],
    ['0.0.5', '^0.0.4', false],
    ['1.2.9', '~1.2.1', true],
    ['1.3.0', '~1.2.1', false],
    ['1.9.0', '>=1.2.0 <2.0.0', true],
    ['2.2.0', '^1.0.0 || ^2.0.0', true],
    ['1.10.0', '>1.9.0', true],
    ['1.0.0', 'invalid', false],
  ] as const)('checks %s against %s', (v, r, ok) =>
    expect(satisfiesCapabilityVersion(v, r)).toBe(ok)
  );
  it('checks nested values including bounds, enum and extra fields', () => {
    validateCapabilityValue(schema, { words: ['ok'], score: 0, lang: 'en' });
    for (const value of [
      {},
      null,
      { words: [''] },
      { words: [1] },
      { words: ['a', 'b', 'c'] },
      { words: [], score: NaN },
      { words: [], score: 1.1 },
      { words: [], lang: 'other' },
      { words: [], extra: true },
    ])
      expect(() => validateCapabilityValue(schema, value)).toThrow(
        'PLUGIN_CAPABILITY_SCHEMA_INVALID'
      );
  });
});
