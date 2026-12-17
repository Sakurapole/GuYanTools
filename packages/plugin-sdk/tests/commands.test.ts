import { describe, expect, it } from 'vitest';
import {
  canRetryCommand,
  commandTimeoutMs,
  isCommandAllowed,
  normalizeCommandContribution,
  validateCommandContributions,
  validateCommandPayload,
  validateCommandProgress,
  validateCommandResult,
  type PluginCommandContribution,
  type PluginCommandSource,
} from '../src/commands';

const plugin = 'guyantools.hello-plugin';
const legacy = { id: plugin + '.stats', title: 'Stats' };
const command: PluginCommandContribution = {
  ...legacy,
  description: 'Usage',
  visibility: 'widget',
  mode: 'action',
  keywords: ['stats'],
  arguments: [
    { name: 'count', type: 'integer', required: true, min: 0, max: 2 },
    { name: 'label', type: 'string', minLength: 1, maxLength: 3 },
    { name: 'active', type: 'boolean' },
  ],
  resultType: 'object',
  timeoutMs: 150,
  cancellable: true,
  idempotent: true,
};

describe('command contributions', () => {
  it('keeps absent commands and legacy declarations compatible', () => {
    validateCommandContributions(undefined, plugin);
    validateCommandContributions([legacy, { ...command, id: plugin + '.stats.more' }], plugin);
    const normalized = normalizeCommandContribution(legacy);
    expect(normalized).toEqual({
      ...legacy,
      timeoutMs: 10000,
      cancellable: false,
      idempotent: false,
    });
    expect(isCommandAllowed(normalized, 'event')).toBe(true);
    expect(legacy).not.toHaveProperty('visibility');
    for (const value of [undefined, null, 0, 'text', [1], { key: 'v' }]) {
      validateCommandPayload(normalized, value);
      validateCommandResult(normalized, value);
    }
  });

  it.each(
    [
      null,
      {},
      [null],
      [legacy, legacy],
      ...[
        { id: 'other.stats' },
        { id: plugin + '.' },
        { id: plugin + '.a..b' },
        { id: plugin + '.bad id' },
        { id: plugin + '.' + 'a'.repeat(200) },
        { title: ' ' },
        { description: 1 },
        { mode: 'unknown' },
        { visibility: null },
        { visibility: 'all' },
        { keywords: [' '] },
        { keywords: 'a' },
        { resultType: 'any' },
        { cancellable: 1 },
        { idempotent: 'true' },
        { timeoutMs: 0 },
        { timeoutMs: 1.1 },
        { timeoutMs: 2147483648 },
        { arguments: {} },
        { arguments: [null] },
        { arguments: [{ name: 'bad', type: 'void' }] },
        { arguments: [{ name: ' ', type: 'number' }] },
        { arguments: [{ name: 'x', type: 'number', required: 1 }] },
        { arguments: [{ name: 'x', type: 'number', min: 2, max: 1 }] },
        { arguments: [{ name: 'x', type: 'number', min: Infinity }] },
        { arguments: [{ name: 'x', type: 'string', min: 1 }] },
        { arguments: [{ name: 'x', type: 'string', minLength: -1 }] },
        { arguments: [{ name: 'x', type: 'string', maxLength: 1, minLength: 2 }] },
        {
          arguments: [
            { name: 'x', type: 'string' },
            { name: 'x', type: 'boolean' },
          ],
        },
      ].map((fields) => [{ ...legacy, ...fields }]),
    ].map((value) => ({ value }))
  )('rejects invalid manifest %#', ({ value }) => {
    expect(() => validateCommandContributions(value, plugin)).toThrow(
      'PLUGIN_CONTRIBUTION_INVALID'
    );
  });
});

describe('command sources', () => {
  const sources: PluginCommandSource[] = [
    'public',
    'internal',
    'widget',
    'context',
    'background',
    'automation',
    'menu',
    'shortcut',
    'quick-launch',
    'event',
  ];
  it.each([
    [undefined, sources.filter((source) => source !== 'automation')],
    ['public', ['public', 'internal', 'widget', 'context', 'menu', 'shortcut', 'quick-launch']],
    ['internal', ['internal']],
    ['widget', ['widget']],
    ['context', ['context']],
    ['background', ['background', 'event']],
    ['automation', ['automation']],
  ] as const)('limits %s to its intended callers', (visibility, allowed) => {
    expect(sources.filter((source) => isCommandAllowed({ ...legacy, visibility }, source))).toEqual(
      allowed
    );
    expect(isCommandAllowed({ ...legacy, visibility }, 'unknown' as PluginCommandSource)).toBe(
      false
    );
  });
});

describe('command invocation', () => {
  it('checks named arguments without coercing or stripping host context', () => {
    validateCommandPayload(command, { count: 0, active: false, context: {} });
    validateCommandPayload(command, { count: 2, label: 'abc' });
    validateCommandPayload({ ...command, arguments: [{ name: 'a', type: 'string' }] }, undefined);
    for (const payload of [
      undefined,
      null,
      [],
      1,
      {},
      Object.create({ count: 1 }),
      { count: undefined },
      ...[null, '1', -1, 1.5, 3, NaN, Infinity].map((count) => ({ count })),
      { count: 1, label: '' },
      { count: 1, label: 'abcd' },
      { count: 1, active: 0 },
    ]) {
      expect(() => validateCommandPayload(command, payload)).toThrow(
        'PLUGIN_COMMAND_ARGUMENT_INVALID'
      );
    }
  });

  it.each([
    ['void', undefined, false],
    ['object', {}, null],
    ['object', { message: 'hi' }, []],
    ['object', {}, new Date()],
    ['array', [], {}],
    ['string', 'ok', 0],
    ['boolean', false, 'true'],
    ['number', 1.5, Infinity],
    ['integer', 1, 1.5],
  ] as const)('checks %s results', (resultType, good, bad) => {
    validateCommandResult({ ...command, resultType }, good);
    expect(() => validateCommandResult({ ...command, resultType }, bad)).toThrow(
      'PLUGIN_COMMAND_RESULT_INVALID'
    );
  });

  it('bounds progress, timeouts and retry permission', () => {
    validateCommandProgress({ progress: 0 });
    validateCommandProgress({ progress: 100, message: 'done' });
    for (const value of [
      null,
      {},
      { progress: NaN },
      { progress: -1 },
      { progress: 101 },
      { progress: 1, message: 3 },
    ]) {
      expect(() => validateCommandProgress(value)).toThrow('PLUGIN_COMMAND_PROGRESS_INVALID');
    }
    expect(commandTimeoutMs(legacy, 20000)).toBe(20000);
    expect(commandTimeoutMs(command, 20000)).toBe(150);
    expect(commandTimeoutMs(command, 10)).toBe(10);
    expect(() => commandTimeoutMs(command, 0)).toThrow('PLUGIN_COMMAND_TIMEOUT_INVALID');
    expect(canRetryCommand(legacy, 'user')).toBe(true);
    expect(canRetryCommand(legacy, 'automatic')).toBe(false);
    expect(canRetryCommand(command, 'automatic')).toBe(true);
  });
});
