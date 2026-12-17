// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { createPinia } from 'pinia';
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils';
import { readFileSync } from 'node:fs';
import { WorkflowEngine, validateWorkflow } from '@/main/plugin-host/workflows';
import type {
  PluginWorkflowApi,
  WorkflowDefinition,
  WorkflowRun,
} from '@/contracts/plugin_workflow';
import PluginWorkflowEditor from './PluginWorkflowEditor.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import { useHomeProfileStore } from '../../stores/home_profile_store';
import {
  arrange,
  graph,
  newWorkflow,
  connectionError,
  dependencies,
  parseValue,
  validKey,
  createNode,
} from './PluginWorkflowGraph';

const engines: WorkflowEngine[] = [];
enableAutoUnmount(afterEach);
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const e of engines.splice(0)) await e.dispose();
});
function engine() {
  const instance = new WorkflowEngine({
    store: { load: async (): Promise<undefined> => undefined, save: async () => {} },
    authorize: () => ({ automation: false, authorized: false, writes: false }),
    invoke: async () => {
      throw new Error('unexpected plugin invocation');
    },
  });
  engines.push(instance);
  return instance;
}
const basic: WorkflowDefinition = {
  version: 1,
  id: 'demo',
  name: '测试',
  enabled: true,
  trigger: { type: 'manual' },
  nodes: [{ id: 'one', type: 'map', inputs: { text: { value: 'hello' } } }],
  outputs: { message: { ref: 'nodes.one.text' } },
};
const result: WorkflowRun = {
  id: 'r1',
  workflowId: 'demo',
  name: '测试',
  startedAt: 100,
  mode: 'manual',
  nodes: [],
  status: 'failed',
};
function setup(workflows: PluginWorkflowApi = engine()) {
  const off = vi.fn();
  vi.stubGlobal('pluginHostApi', {
    workflows,
    listPlugins: async () => [
      {
        enabled: true,
        status: 'enabled',
        manifest: {
          id: 'demo',
          displayName: 'Demo',
          capabilities: [
            {
              id: 'files',
              operations: ['write', 'hidden'],
              operationContracts: { write: { automation: true, writes: true } },
            },
          ],
          contributes: {
            commands: [
              { id: 'demo.allowed', title: '公开自动化', visibility: 'automation' },
              { id: 'demo.internal', title: '私有命令', visibility: 'internal' },
            ],
          },
        },
      },
    ],
    onContributionsChanged: () => off,
  });
  const pinia = createPinia();
  const wrapper = mount(PluginWorkflowEditor, {
    global: { plugins: [pinia], stubs: { UiScrollbar: { template: '<div><slot/></div>' } } },
  });
  async function click(label: string) {
    const button = wrapper.findAll('gt-button').find((b) => b.text() === label);
    expect(button, label).toBeDefined();
    await button!.trigger('click');
    await flushPromises();
  }
  return { wrapper, click, off, pinia };
}
describe('workflow graph', () => {
  it.each(['download-video', 'screenshot-knowledge', 'classify-files'])(
    'represents dependencies in %s',
    (file) => {
      const def = JSON.parse(
        readFileSync('../examples/workflows/' + file + '.json', 'utf8')
      ) as WorkflowDefinition;
      expect(validateWorkflow(def).valid).toBe(true);
      const view = graph(def);
      expect(view.cards).toHaveLength(def.nodes.length + 2);
      for (const e of view.links)
        expect(view.positions.get(e.to)).not.toEqual(view.positions.get(e.from));
    }
  );
  it('includes references in cycle checks and handles multiple branches', () => {
    const def = newWorkflow();
    def.nodes.push(createNode(def, 'map', ''));
    def.nodes.push(createNode(def, 'map', 'step1'));
    delete def.nodes[1].dependsOn;
    const links = dependencies(def.nodes);
    expect(connectionError(links, 'step2', 'step1')).toContain('循环');
    expect(connectionError(links, 'step1', 'step2')).toContain('已连接');
    expect(connectionError(links, 'step2', 'step2')).toBeTruthy();
    const positions = arrange(
      ['a', 'b', 'c'],
      [
        { from: 'a', to: 'c' },
        { from: 'b', to: 'c' },
      ]
    );
    expect(positions.get('a')?.y).not.toBe(positions.get('b')?.y);
  });
  it('parses typed inputs without accepting dangerous mapping keys', () => {
    expect(parseValue('true', 'boolean')).toBe(true);
    expect(() => parseValue('[]', 'object')).toThrow();
    for (const key of ['__proto__', 'constructor', 'prototype', 'a.b', ''])
      expect(validKey(key)).toBe(false);
  });
});

describe('visual workflow workspace', () => {
  it('creates, moves, connects and removes nodes with keyboard support', async () => {
    const { wrapper, click } = setup();
    await flushPromises();
    await wrapper.get('[data-add=map]').trigger('click');
    const card = wrapper.get('[data-id=step1] .step__body');
    await card.trigger('keydown', { key: 'ArrowDown' });
    expect(wrapper.get('[data-id=step1]').attributes('style')).toContain('top: 56px');
    await click('触发器');
    await wrapper.get('[data-add=condition]').trigger('click');
    await wrapper.get('[data-id=step1] .step__port').trigger('click');
    await wrapper.get('[data-id=step2] .step__body').trigger('click');
    expect(wrapper.text()).toContain('断开');
    await click('断开');
    await wrapper.get('[data-id=step2] .step__body').trigger('keydown', { key: 'Delete' });
    expect(wrapper.find('[data-id=step2]').exists()).toBe(false);
  });
  it('uses only automation commands and validates before saving', async () => {
    const host = engine();
    const save = vi.spyOn(host, 'saveDefinition');
    const { wrapper, click } = setup(host);
    await flushPromises();
    await wrapper.get('[data-add=command]').trigger('click');
    await click('保存');
    expect(save).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('INVALID_COMMAND');
    const select = (name: string) =>
      wrapper.findAllComponents(UiSelect).find((s) => s.attributes('aria-label') === name)!;
    select('选择插件').vm.$emit('update:modelValue', 'demo');
    await flushPromises();
    expect(select('自动化命令').props('options')).toEqual([
      { label: '公开自动化', value: 'demo.allowed' },
    ]);
    select('自动化命令').vm.$emit('update:modelValue', 'demo.allowed');
    await flushPromises();
    await wrapper.trigger('keydown', { key: 's', ctrlKey: true });
    await flushPromises();
    expect(save).toHaveBeenCalledOnce();
  });
  it('runs the actual mapping engine, reads explicit outputs and deletes only after confirmation', async () => {
    const host = engine();
    await host.saveDefinition(basic);
    const run = vi.spyOn(host, 'run');
    const { wrapper, click } = setup(host);
    await flushPromises();
    await click('运行');
    expect(run).not.toHaveBeenCalled();
    await click('确认运行');
    expect(run).toHaveBeenCalledWith('demo', {});
    await click('刷新');
    expect(wrapper.text()).toContain('hello');
    await click('删除');
    expect(await host.listDefinitions()).toHaveLength(1);
    await click('确定');
    expect(await host.listDefinitions()).toEqual([]);
  });
  it('imports a disabled draft without overwriting the saved ID and can export and trial it', async () => {
    const host = engine();
    const trial = vi.spyOn(host, 'trial');
    const { wrapper, click } = setup(host);
    await flushPromises();
    await click('导入');
    const text = () => wrapper.getComponent(UiTextarea);
    text().vm.$emit('update:modelValue', '{');
    await click('校验并导入');
    expect(wrapper.text()).toContain('有效');
    text().vm.$emit('update:modelValue', JSON.stringify(basic));
    await click('校验并导入');
    expect(wrapper.getComponent(UiSwitch).props('modelValue')).toBe(false);
    await click('导出');
    const exported = JSON.parse(text().props('modelValue'));
    expect(exported.id).not.toBe(basic.id);
    expect(exported.enabled).toBe(false);
    await click('返回');
    await click('试跑');
    expect(trial).not.toHaveBeenCalled();
    await click('确认试跑');
    expect(trial).toHaveBeenCalledWith(exported, {});
    expect(await host.listDefinitions()).toEqual([]);
  });
  it('cancels live runs, explicitly retries and unsubscribes', async () => {
    const host = engine();
    await host.saveDefinition(basic);
    const run = vi.spyOn(host, 'run').mockResolvedValue(result.id);
    vi.spyOn(host, 'listRuns').mockResolvedValue([result]);
    vi.spyOn(host, 'getRun')
      .mockResolvedValueOnce({ ...result, status: 'running' })
      .mockResolvedValue({ ...result, status: 'cancelled' });
    const cancel = vi.spyOn(host, 'cancel').mockResolvedValue(true);
    const { wrapper, click, off } = setup(host);
    await flushPromises();
    await click('运行');
    await click('确认运行');
    await click('取消运行');
    expect(cancel).toHaveBeenCalledWith('r1');
    await click('重新运行');
    expect(run).toHaveBeenCalledOnce();
    await click('确认运行');
    expect(run).toHaveBeenCalledTimes(2);
    wrapper.unmount();
    expect(off).toHaveBeenCalledOnce();
  });
  it('discards stale definitions after switching profiles', async () => {
    const host = engine();
    const pending = Promise.withResolvers<WorkflowDefinition[]>();
    vi.spyOn(host, 'listDefinitions').mockReturnValueOnce(pending.promise).mockResolvedValue([]);
    const { wrapper, pinia } = setup(host);
    useHomeProfileStore(pinia).activeProfileKey = 'second';
    await flushPromises();
    pending.resolve([basic]);
    await flushPromises();
    expect(wrapper.find('[data-id=one]').exists()).toBe(false);
  });
});

it('only offers permitted automation operations and requests an explicit write destination', async () => {
  const { wrapper } = setup();
  await flushPromises();
  await wrapper.get('[data-add=capability]').trigger('click');
  const byOption = (value: string) =>
    wrapper
      .findAllComponents(UiSelect)
      .find((s) => s.props('options').some((option: {value:string|number}) => option.value === value))!;
  byOption('demo').vm.$emit('update:modelValue', 'demo');
  await flushPromises();
  byOption('files').vm.$emit('update:modelValue', 'files');
  await flushPromises();
  expect(byOption('write').props('options')).toEqual([{ label: 'write', value: 'write' }]);
  byOption('write').vm.$emit('update:modelValue', 'write');
  await flushPromises();
  expect(wrapper.text()).toContain('冲突策略');
  expect(wrapper.text()).toContain('必须指定目标');
});

it('allows selecting an event trigger and configuring typed defaults', async () => {
  const host = engine();
  const { wrapper, click } = setup(host);
  await flushPromises();
  wrapper
    .findAllComponents(UiSelect)
    .find((s) => s.props('options').some((option: {value:string|number}) => option.value === 'event'))!
    .vm.$emit('update:modelValue', 'event');
  await click('＋ 添加输入');
  await click('设置默认值');
  await wrapper.get('[data-add=map]').trigger('click');
  await click('保存');
  expect((await host.listDefinitions())[0]).toMatchObject({
    trigger: { type: 'event', event: 'downloads.completed' },
    inputs: [{ name: 'input1', type: 'string', default: '' }],
  });
});
