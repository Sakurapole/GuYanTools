import { describe, expect, it } from 'vitest';
import { h, render } from '@stencil/vitest';
import type { GtTree } from './gt-tree/gt-tree';
import type { GtTreeNodeItem } from './gt-tree-node-item/gt-tree-node-item';
import type { GtTransferBox } from './gt-transfer-box/gt-transfer-box';
import './gt-tree/gt-tree';
import './gt-tree-node-item/gt-tree-node-item';
import './gt-transfer-box/gt-transfer-box';

type TreeElement = HTMLElement & Pick<GtTree, 'expandedIds' | 'selectedId' | 'refresh'>;
type NodeElement = HTMLElement & Pick<GtTreeNodeItem, 'node'>;
type TransferElement = HTMLElement & Pick<GtTransferBox, 'modelValue'>;

function row(element: Element): HTMLElement {
  return element.shadowRoot!.querySelector<HTMLElement>('[role="treeitem"]')!;
}

function drag(type: string, clientY = 20): DragEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, 'dataTransfer', {
    value: { setData() {}, effectAllowed: '', dropEffect: '' },
  });
  return event as DragEvent;
}

describe('tree and transfer primitives', () => {
  it('preserves node identity and metadata while requesting controlled expansion and selection', async () => {
    const child = { id: 'profile', label: 'Profile', profileId: 42, data: { path: '/remote' } };
    const folder = { id: 'folder', label: 'Folder', children: [child] };
    const { root, spyOnEvent, waitForChanges } = await render(<gt-tree nodes={[folder]} />);
    const expanded = spyOnEvent('gt-expanded-change');
    const selected = spyOnEvent('gt-select');
    const node = root.shadowRoot!.querySelector('gt-tree-node-item')!;
    row(node).click();
    await waitForChanges();
    expect(expanded).toHaveReceivedEventDetail({ value: ['folder'] });
    expect(row(node).getAttribute('aria-expanded')).toBe('false');
    (root as TreeElement).expandedIds = ['folder'];
    await waitForChanges();
    row(node.shadowRoot!.querySelector('gt-tree-node-item')!).click();
    expect(selected).toHaveReceivedEventDetail({ node: child });
    expect(selected.events[0].detail.node).toBe(child);
    expect((root as TreeElement).selectedId).toBe('');
  });

  it('honors disabled/selectable behavior and keyboard activation', async () => {
    const node = { id: 'x', label: 'Disabled', disabled: true };
    const { root, spyOnEvent, waitForChanges } = await render(<gt-tree-node-item node={node} />);
    const selected = spyOnEvent('gt-select');
    row(root).click();
    row(root).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(selected.events.length).toBe(0);
    (root as NodeElement).node = { ...node, disabled: false };
    await waitForChanges();
    row(root).dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(selected.events.length).toBe(1);
  });

  it('refreshes deeply mutated labels without replacing node identities', async () => {
    const child = { id: 'child', label: 'Before' };
    const parent = { id: 'parent', label: 'Parent', children: [child] };
    const { root, waitForChanges } = await render(
      <gt-tree nodes={[parent]} expandedIds={['parent']} />
    );
    child.label = 'After';
    await (root as TreeElement).refresh();
    await waitForChanges();
    const parentElement = root.shadowRoot!.querySelector('gt-tree-node-item')!;
    const childElement = parentElement.shadowRoot!.querySelector('gt-tree-node-item')!;
    expect(childElement.shadowRoot!.querySelector('[part="label"]')!.textContent).toBe('After');
    expect((childElement as NodeElement).node).toBe(child);
  });

  it('activates selectable nodes and preserves prevented native context events', async () => {
    const node = { id: 'profile', label: 'Profile', profileId: 9, selectable: true };
    const { root, spyOnEvent } = await render(<gt-tree nodes={[node]} />);
    const activated = spyOnEvent('gt-activate');
    const context = spyOnEvent('gt-contextmenu');
    const target = row(root.shadowRoot!.querySelector('gt-tree-node-item')!);
    target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(activated).toHaveReceivedEventDetail({ node });
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    expect(context.events[0].detail.event).toBe(event);
    expect(context.events[0].detail.node).toBe(node);
    expect(event.defaultPrevented).toBe(true);
  });

  it('resolves before, inside, and after drop positions from the row geometry', async () => {
    const node = { id: 'target', label: 'Target' };
    const { root, spyOnEvent } = await render(<gt-tree-node-item node={node} />);
    const target = row(root);
    target.getBoundingClientRect = () => ({ top: 0, height: 100 }) as DOMRect;
    const dropped = spyOnEvent('gt-node-drop');
    target.dispatchEvent(drag('drop', 10));
    target.dispatchEvent(drag('drop', 50));
    target.dispatchEvent(drag('drop', 90));
    expect(dropped.events.map((event) => event.detail.position)).toEqual([
      'before',
      'inside',
      'after',
    ]);
  });

  it('retains DragEvent payload and blocks self and disabled drops', async () => {
    const source = { id: 'a', label: 'A' };
    const target = { id: 'b', label: 'B' };
    const { root, spyOnEvent } = await render(
      <gt-tree nodes={[source, target, { id: 'c', label: 'C', disabled: true }]} />
    );
    const dropped = spyOnEvent('gt-drop');
    const nodes = root.shadowRoot!.querySelectorAll('gt-tree-node-item');
    row(nodes[0]).dispatchEvent(drag('dragstart'));
    row(nodes[0]).dispatchEvent(drag('drop'));
    row(nodes[2]).dispatchEvent(drag('drop'));
    expect(dropped.events.length).toBe(0);
    const event = drag('drop', 0);
    row(nodes[1]).dispatchEvent(event);
    expect(dropped).toHaveReceivedEventDetail({
      event,
      node: target,
      draggedNode: source,
      position: 'inside',
    });
    expect(dropped.events[0].detail.event).toBe(event);
    row(nodes[1]).dispatchEvent(drag('drop'));
    expect(dropped.events.length).toBe(1);
  });

  it('adds enabled choices in source order and retains locked selections when clearing', async () => {
    const items = [
      { key: 'a', label: 'A', locked: true },
      { key: 'b', label: 'B' },
      { key: 'c', label: 'C', disabled: true },
    ];
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-transfer-box items={items} modelValue={['a']} />
    );
    const changed = spyOnEvent('gt-change');
    root
      .shadowRoot!.querySelector('[data-action="add-all"]')!
      .shadowRoot!.querySelector('button')!
      .click();
    expect(changed).toHaveReceivedEventDetail({ value: ['a', 'b'] });
    expect((root as TransferElement).modelValue).toEqual(['a']);
    (root as TransferElement).modelValue = ['a', 'b'];
    await waitForChanges();
    root
      .shadowRoot!.querySelector('[data-action="remove-all"]')!
      .shadowRoot!.querySelector('button')!
      .click();
    expect(changed).toHaveReceivedEventDetail({ value: ['a'] });
  });

  it('reorders locked items but prevents their removal and disabled source additions', async () => {
    const items = [
      { key: 'a', label: 'A', locked: true },
      { key: 'b', label: 'B' },
      { key: 'c', label: 'C', disabled: true },
    ];
    const { root, spyOnEvent } = await render(
      <gt-transfer-box items={items} modelValue={['a', 'b']} />
    );
    const changed = spyOnEvent('gt-change');
    root.shadowRoot!.querySelector<HTMLElement>('[data-key="a"] [data-action="down"]')!.click();
    expect(changed).toHaveReceivedEventDetail({ value: ['b', 'a'] });
    root.shadowRoot!.querySelector<HTMLElement>('[data-key="a"] [data-action="remove"]')!.click();
    root
      .shadowRoot!.querySelector<HTMLElement>('[data-source-key="c"]')!
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(changed.events.length).toBe(1);
  });

  it('adds by double click and normalizes unknown and duplicate selections on update', async () => {
    const items = [
      { key: 'a', label: 'A' },
      { key: 'b', label: 'B' },
    ];
    const { root, spyOnEvent } = await render(
      <gt-transfer-box items={items} modelValue={['missing', 'a', 'a']} />
    );
    const changed = spyOnEvent('gt-change');
    root
      .shadowRoot!.querySelector('[data-source-key="b"]')!
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(changed).toHaveReceivedEventDetail({ value: ['a', 'b'] });
    root
      .shadowRoot!.querySelector('[data-source-key="a"]')!
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(changed.events.length).toBe(1);
  });

  it('inserts dragged source items at target positions and removes target items by dropping on source', async () => {
    const items = [
      { key: 'a', label: 'A' },
      { key: 'b', label: 'B' },
      { key: 'c', label: 'C' },
    ];
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-transfer-box items={items} modelValue={['a', 'b']} />
    );
    const changed = spyOnEvent('gt-change');
    root.shadowRoot!.querySelector('[data-source-key="c"]')!.dispatchEvent(drag('dragstart'));
    root.shadowRoot!.querySelector('[data-key="a"]')!.dispatchEvent(drag('drop', 0));
    expect(changed).toHaveReceivedEventDetail({ value: ['c', 'a', 'b'] });
    (root as TransferElement).modelValue = ['c', 'a', 'b'];
    await waitForChanges();
    root.shadowRoot!.querySelector('[data-key="b"]')!.dispatchEvent(drag('dragstart'));
    root.shadowRoot!.querySelector('[part~="source-panel"]')!.dispatchEvent(drag('drop'));
    expect(changed).toHaveReceivedEventDetail({ value: ['c', 'a'] });
  });
});
