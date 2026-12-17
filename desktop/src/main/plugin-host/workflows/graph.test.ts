import { describe, it, expect } from 'vitest';
import type { WorkflowDefinition, WorkflowNode } from '@/contracts/plugin_workflow';
import { validateWorkflow } from './graph';
const map: WorkflowNode = { id: 'first', type: 'map', inputs: { value: { ref: 'input.text' } } };
const definition: WorkflowDefinition = {
  version: 1,
  id: 'demo',
  name: 'Demo',
  enabled: true,
  trigger: { type: 'manual' },
  inputs: [{ name: 'text', type: 'string' }],
  nodes: [map],
};
describe('workflow graph validation', () => {
  it('orders references and detects implicit cycles', () => {
    const last: WorkflowNode = {
      id: 'last',
      type: 'command',
      pluginId: 'demo',
      commandId: 'demo.run',
      write: { target: { ref: 'nodes.first.value' }, conflict: 'fail' },
    };
    expect(validateWorkflow({ ...definition, nodes: [last, map] }).order).toEqual([
      'first',
      'last',
    ]);
    expect(
      validateWorkflow({ ...definition, nodes: [last, { ...map, dependsOn: ['last'] }] }).errors
    ).toEqual(['CYCLE']);
  });
  it.each([
    ['version', { version: 2 }],
    ['duplicate', { nodes: [map, map] }],
    ['invalid registration', { trigger: { type: 'event', event: 'bogus' } }],
    ['missing input', { inputs: [] }],
    ['wrong default', { inputs: [{ name: 'text', type: 'string', default: 5 }] }],
    ['invalid path', { outputs: { v: { ref: 'input.text.length' } } }],
    ['missing map field', { outputs: { v: { ref: 'nodes.first.none' } } }],
    ['unsafe path', { outputs: { v: { ref: 'nodes.first.constructor' } } }],
    ['missing dependency', { nodes: [{ ...map, dependsOn: ['no'] }] }],
    [
      'unknown input type',
      {
        nodes: [{ ...map, when: { left: { ref: 'input.text' }, op: 'gt', right: { value: 12 } } }],
      },
    ],
    [
      'wrong owner',
      { nodes: [{ id: 'a', type: 'command', pluginId: 'demo', commandId: 'other.run' }] },
    ],
    [
      'write policy',
      {
        nodes: [
          {
            id: 'a',
            type: 'command',
            pluginId: 'demo',
            commandId: 'demo.run',
            write: { target: { value: 'grant' } },
          },
        ],
      },
    ],
    [
      'budget',
      {
        nodes: Array.from({ length: 25 }, (_, i) => ({
          id: String(i),
          type: 'command',
          pluginId: 'demo',
          commandId: 'demo.run',
          retries: 3,
        })),
      },
    ],
    ['timeout', { timeoutMs: 120001 }],
    ['payload size', { outputs: { v: { value: 'x'.repeat(131073) } } }],
  ] as const)('rejects invalid %s', (_, patch) => {
    expect(validateWorkflow({ ...definition, ...patch } as WorkflowDefinition).valid).toBe(false);
  });
});
