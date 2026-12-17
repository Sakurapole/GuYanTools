import { describe, expect, it } from 'vitest';
import { validateAiToolContributions } from '../src/ai_tools';
import type { PluginCommandContribution } from '../src/commands';
const command: PluginCommandContribution = {
  id: 'demo.count',
  title: 'Count',
  visibility: 'automation',
  resultType: 'integer',
};
const tool = {
  id: 'count',
  title: 'Count',
  description: 'Count active items',
  commandId: command.id,
  effect: 'read',
};
const perms = ['commands.execute'];
describe('AI tool declarations', () => {
  it('preserves opt-out and accepts explicit automation tools only', () => {
    validateAiToolContributions(undefined, undefined, undefined);
    validateAiToolContributions([], [], undefined);
    validateAiToolContributions([tool], [command], perms);
    validateAiToolContributions(
      [{ ...tool, effect: 'action' }],
      [{ ...command, resultType: 'void' }],
      perms
    );
    expect(() => validateAiToolContributions([tool], [command], [])).toThrow(
      'PLUGIN_PERMISSION_INVALID'
    );
  });
  it('rejects malformed, redundant and ambiguous references', () => {
    for (const value of [
      null,
      {},
      [null],
      [tool, tool],
      [tool, { ...tool, id: 'duplicate' }],
      ...[
        { id: ' ' },
        { description: '' },
        { effect: 'auto' },
        { commandId: 'other.run' },
        { input: 'context' },
      ].map((p) => [{ ...tool, ...p }]),
    ]) {
      expect(() => validateAiToolContributions(value, [command], perms)).toThrow(
        'PLUGIN_CONTRIBUTION_INVALID'
      );
    }
  });
  it('rejects arbitrary context, sensitive arguments, nested values and text read results', () => {
    for (const change of [
      { visibility: 'public' as const },
      { visibility: undefined },
      { resultType: 'string' as const },
      { resultType: 'object' as const },
      { arguments: [{ name: 'raw', type: 'array' as const }] },
      ...[
        'api_key',
        'token',
        'password',
        'path',
        'sessionId',
        'prototype',
        '__proto__',
        'context',
        'headers',
      ].map((name) => ({ arguments: [{ name, type: 'string' as const }] })),
    ])
      expect(() => validateAiToolContributions([tool], [{ ...command, ...change }], perms)).toThrow(
        'PLUGIN_CONTRIBUTION_INVALID'
      );
  });
});
