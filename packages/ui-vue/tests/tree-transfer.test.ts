import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import UiTree from '../src/components/UiTree.vue';
import UiTreeNodeItem from '../src/components/UiTreeNodeItem.vue';
import UiTransferBox from '../src/components/UiTransferBox.vue';

// Test the adapter contract independently of Stencil's separately built runtime.
vi.mock('../src/register', () => ({ ensureGuYanElements() {} }));

describe('tree and transfer Vue compatibility', () => {
  it('forwards original node metadata and original native events', async () => {
    const node = { id: 'profile', label: 'Profile', profileId: 9, data: { path: '/root' } };
    const wrapper = mount(UiTree, { props: { nodes: [node], expandedIds: ['folder'] } });
    const element = wrapper.find('gt-tree');
    const contextEvent = new MouseEvent('contextmenu');
    const dragEvent = new MouseEvent('drop') as DragEvent;
    const payload = { event: dragEvent, node, draggedNode: node, position: 'before' };
    await element.trigger('gt-select', { detail: { node } });
    await element.trigger('gt-contextmenu', { detail: { event: contextEvent, node } });
    await element.trigger('gt-drop', { detail: payload });
    await element.trigger('gt-expanded-change', { detail: { value: ['folder', 'child'] } });
    expect(wrapper.emitted('select')?.[0][0]).toBe(node);
    expect(wrapper.emitted('contextmenu')?.[0][0]).toEqual({ event: contextEvent, node });
    expect(wrapper.emitted('drop')?.[0][0]).toBe(payload);
    expect(wrapper.emitted('update:expandedIds')).toEqual([[['folder', 'child']]]);
    expect(wrapper.props('expandedIds')).toEqual(['folder']);
    expect((element.element as HTMLElement & { nodes: (typeof node)[] }).nodes[0]).toBe(node);
  });

  it('keeps standalone node toggle and drag event payloads', async () => {
    const node = { id: 'node', label: 'Node', children: [] };
    const wrapper = mount(UiTreeNodeItem, { props: { node, level: 2 } });
    const element = wrapper.find('gt-tree-node-item');
    await element.trigger('gt-toggle', { detail: { node } });
    await element.trigger('gt-dragstart', { detail: { node } });
    expect(wrapper.emitted('toggle')?.[0][0]).toBe(node);
    expect(wrapper.emitted('dragstart')?.[0][0]).toBe(node);
    expect((element.element as HTMLElement & { node: typeof node }).node).toBe(node);
  });

  it('forwards controlled transfer values and emits both legacy change events', async () => {
    const wrapper = mount(UiTransferBox, {
      props: { items: [{ key: 'a', label: 'A' }], modelValue: [] },
    });
    const value = ['a'];
    await wrapper.find('gt-transfer-box').trigger('gt-change', { detail: { value } });
    expect(wrapper.emitted('update:modelValue')).toEqual([[value]]);
    expect(wrapper.emitted('change')).toEqual([[value]]);
    expect(wrapper.props('modelValue')).toEqual([]);
  });
});
