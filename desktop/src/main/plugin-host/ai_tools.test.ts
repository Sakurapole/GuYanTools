import { PluginCommandRouter } from './command_router';
import { generateText, stepCountIs } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { describe, it, expect, vi } from 'vitest';
import type { PluginCommandContribution, PluginAiToolContribution } from '@guyantools/plugin-sdk';
import { PluginAiToolBridge } from './ai_tools';

const scope = { conversationId: 'chat-1', providerId: 'provider', modelId: 'model' };
const ref = { pluginId: 'demo', toolId: 'count' };
function setup(effect: 'read' | 'action' = 'read') {
  const command: PluginCommandContribution = {
    id: 'demo.count',
    title: 'Run',
    visibility: 'automation',
    resultType: effect === 'read' ? 'integer' : 'object',
    arguments: [{ name: 'limit', type: 'integer', min: 1, max: 9, required: true }],
  };
  const declaration: PluginAiToolContribution = {
    id: ref.toolId,
    title: 'Count',
    description: 'Count items',
    commandId: command.id,
    effect,
  };
  const record = {
    enabled: true,
    status: 'enabled',
    packageSha256: 'hash1',
    approvedPermissions: ['commands.execute'],
    manifest: {
      id: 'demo',
      displayName: 'Demo',
      version: '1',
      permissions: ['commands.execute'],
      contributes: {
        commands: [command, { ...command, id: 'demo.hidden' }],
        aiTools: [declaration],
      },
    },
  };
  let workspace = 'one';
  const confirmAction = vi.fn(async () => true);
  const invoke = vi.fn(
    async (
      _id: string,
      _cmd: string,
      _input: unknown,
      _signal: AbortSignal
    ): Promise<{ accepted: boolean; result?: unknown }> => ({
      accepted: true,
      result: effect === 'read' ? 7 : { password: 'private' },
    })
  );
  const audit = vi.fn();
  const bridge = new PluginAiToolBridge({
    listPlugins: () => [record],
    getWorkspaceKey: () => workspace,
    confirmAction,
    invoke,
    audit,
  });
  const controller = new AbortController();
  const tools = () => bridge.createChatTools(scope, controller.signal);
  function approve() {
    bridge.setApproval('demo', 'count', true);
    bridge.setChatTools(scope, [ref]);
  }
  function getCall() {
    const t = Object.values(tools())[0];
    return (args: unknown) => t.execute!(args, { toolCallId: 'test', messages: [] });
  }
  return {
    bridge,
    command,
    declaration,
    record,
    confirmAction,
    invoke,
    audit,
    controller,
    tools,
    approve,
    getCall,
    switchWorkspace: () => {
      workspace = 'two';
    },
  };
}
describe('PluginAiToolBridge', () => {
  it('defaults to no tools and requires separate workspace and per-chat approval', () => {
    const { bridge, tools, controller } = setup();
    expect(tools()).toEqual({});
    expect(() => bridge.setChatTools(scope, [ref])).toThrow();
    expect(() => bridge.setApproval('demo', 'hidden', true)).toThrow();
    bridge.setApproval('demo', 'count', true);
    expect(tools()).toEqual({});
    bridge.setChatTools(scope, [ref]);
    expect(bridge.list('demo', scope)).toMatchObject([
      { approved: true, selected: true, output: 'integer' },
    ]);
    expect(Object.keys(tools())).toHaveLength(1);
    for (const change of [
      { conversationId: 'other' },
      { providerId: 'other' },
      { modelId: 'other' },
    ])
      expect(bridge.createChatTools({ ...scope, ...change }, controller.signal)).toEqual({});
    expect(JSON.stringify(tools())).not.toContain('demo.hidden');
  });
  it('invokes the declared owner only with validated model arguments and no chat context', async () => {
    const { approve, getCall, invoke, confirmAction, audit } = setup();
    approve();
    const call = getCall();
    for (const input of [
      null,
      [],
      {},
      { limit: 0 },
      { limit: 10 },
      { limit: 1.5 },
      { limit: '2' },
      { limit: 2, token: 'secret' },
      { limit: 2, history: ['secret'] },
    ])
      expect(await call(input)).toEqual({ ok: false });
    expect(invoke).not.toHaveBeenCalled();
    expect(await call({ limit: 3 })).toEqual({ ok: true, value: 7 });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'demo',
      'demo.count',
      { limit: 3 },
      expect.any(AbortSignal)
    );
    expect(confirmAction).not.toHaveBeenCalled();
    expect(JSON.stringify(audit.mock.calls)).not.toMatch(/limit|secret|chat-1/);
  });
  it('confirms every action, strips arbitrary results and audits denied attempts', async () => {
    const { approve, confirmAction, invoke, audit, getCall } = setup('action');
    approve();
    const call = getCall();
    confirmAction.mockResolvedValueOnce(false);
    expect(await call({ limit: 2 })).toEqual({ ok: false });
    expect(invoke).not.toHaveBeenCalled();
    expect(await call({ limit: 2 })).toEqual({ ok: true });
    expect(confirmAction).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ result: 'denied', operation: 'ai.tool.invoke.count' })
    );
    expect(JSON.stringify(audit.mock.calls)).not.toContain('private');
  });
  it('requires confirmation for text arguments and rejects paths, credentials and overly long input', async () => {
    const { command, approve, confirmAction, getCall, invoke } = setup();
    command.arguments = [{ name: 'term', type: 'string', required: true }];
    approve();
    const call = getCall();
    for (const term of ['x'.repeat(257), '/home/test', 'Bearer secret', 'file:///local'])
      expect(await call({ term })).toEqual({ ok: false });
    expect(invoke).not.toHaveBeenCalled();
    expect(await call({ term: 'weather' })).toEqual({ ok: true, value: 7 });
    expect(confirmAction).toHaveBeenCalledOnce();
  });
  it('blocks stale callbacks after revocation, model deselection, permission or package changes', async () => {
    for (const change of [
      'revoke',
      'disable',
      'grant',
      'permission',
      'declaration',
      'upgrade',
      'workspace',
      'deselect',
      'dispose',
      'abort',
    ]) {
      const { bridge, controller, declaration, record, approve, getCall, invoke, switchWorkspace } =
        setup();
      approve();
      const call = getCall();
      switch (change) {
        case 'revoke':
          bridge.setApproval('demo', 'count', false);
          approve();
          break;
        case 'disable':
          record.enabled = false;
          break;
        case 'grant':
          record.approvedPermissions = [];
          break;
        case 'permission':
          record.manifest.permissions = [];
          break;
        case 'declaration':
          declaration.description = 'changed';
          break;
        case 'upgrade':
          record.packageSha256 = 'hash2';
          break;
        case 'workspace':
          switchWorkspace();
          break;
        case 'deselect':
          bridge.setChatTools(scope, []);
          break;
        case 'dispose':
          bridge.clear();
          break;
        case 'abort':
          controller.abort();
          break;
      }
      expect(await call({ limit: 2 })).toEqual({ ok: false });
      expect(invoke).not.toHaveBeenCalled();
    }
  });
  it('rechecks after confirmation and discards late replies after revocation', async () => {
    const { bridge, approve, confirmAction, getCall, invoke } = setup('action');
    approve();
    confirmAction.mockImplementationOnce(async () => {
      bridge.clearPlugin('demo');
      return true;
    });
    expect(await getCall()({ limit: 2 })).toEqual({ ok: false });
    expect(invoke).not.toHaveBeenCalled();
    approve();
    invoke.mockImplementationOnce(async () => {
      bridge.setApproval('demo', 'count', false);
      return { accepted: true, result: {} };
    });
    expect(await getCall()({ limit: 2 })).toEqual({ ok: false });
    expect(invoke.mock.calls[0][3].aborted).toBe(true);
  });
  it('never returns unexpected command values or raw errors to a provider', async () => {
    const { approve, getCall, invoke, audit } = setup();
    approve();
    const call = getCall();
    invoke
      .mockResolvedValueOnce({ accepted: true, result: 'sensitive' })
      .mockRejectedValueOnce(new Error('sensitive'));
    expect(await call({ limit: 2 })).toEqual({ ok: false });
    expect(await call({ limit: 2 })).toEqual({ ok: false });
    expect(JSON.stringify(audit.mock.calls)).not.toContain('sensitive');
  });
  it('runs an offline provider round trip with only the selected schema and filtered result', async () => {
    const { approve, tools, invoke } = setup('action');
    approve();
    const available = tools();
    const toolName = Object.keys(available)[0];
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    };
    let step = 0;
    const model = new MockLanguageModelV3({
      doGenerate: async () =>
        step++ === 0
          ? {
              content: [
                {
                  type: 'tool-call',
                  toolCallId: 'call',
                  toolName,
                  input: JSON.stringify({ limit: 2 }),
                },
              ],
              finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
              usage,
              warnings: [],
            }
          : {
              content: [{ type: 'text', text: 'done' }],
              finishReason: { unified: 'stop', raw: 'stop' },
              usage,
              warnings: [],
            },
    });
    const response = await generateText({
      model,
      tools: available,
      prompt: 'Offline fixture',
      stopWhen: stepCountIs(2),
    });
    expect(response.steps).toHaveLength(2);
    expect(response.text).toBe('done');
    expect(invoke).toHaveBeenCalledOnce();
    expect(model.doGenerateCalls[0].tools).toHaveLength(1);
    expect(model.doGenerateCalls[0].tools?.[0]).toMatchObject({
      name: toolName,
      inputSchema: {
        properties: { limit: { minimum: 1, maximum: 9 } },
        additionalProperties: false,
      },
    });
    expect(JSON.stringify(model.doGenerateCalls)).not.toMatch(
      /demo.count|demo.hidden|chat-1|password|private/
    );
  });
  it('passes an approved command through the host automation gate', async () => {
    const { record, command } = setup();
    const router = new PluginCommandRouter();
    const handler = vi.fn(() => 4);
    router.register('demo', command, handler);
    await expect(
      router.execute('demo', command.id, { limit: 2 }, { source: 'public' })
    ).rejects.toThrow();
    const bridge = new PluginAiToolBridge({
      listPlugins: () => [record],
      getWorkspaceKey: () => 'one',
      audit: vi.fn(),
      invoke: (pluginId, commandId, input, signal) =>
        router.execute(pluginId, commandId, input, { source: 'automation', signal }),
    });
    bridge.setApproval('demo', 'count', true);
    bridge.setChatTools(scope, [ref]);
    const [selected] = Object.values(bridge.createChatTools(scope, new AbortController().signal));
    const output = await selected.execute!({ limit: 2 }, { toolCallId: 'call', messages: [] });
    expect(output).toEqual({ ok: true, value: 4 });
    expect(handler).toHaveBeenCalledExactlyOnceWith(
      { limit: 2 },
      expect.objectContaining({ source: 'automation' })
    );
  });
});
