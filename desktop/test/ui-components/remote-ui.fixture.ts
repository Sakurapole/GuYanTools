import '@guyantools/ui-core/tokens.css';
import {
  applyRemoteFrame,
  REMOTE_COMPONENT_TAGS,
  type RemoteEvent,
  type RemoteNode,
  type RemoteOperation,
  type RemoteTree,
} from '@guyantools/plugin-sdk';
import { remoteWidgetDom } from '../../src/windows/main/widgets/home/remote_widget_dom';

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function until<T>(check: () => T | undefined, message: string): Promise<T> {
  const until = performance.now() + 3000;
  while (performance.now() < until) {
    const result = check();
    if (result !== undefined) return result;
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  throw new Error(message);
}

export async function verifyRemoteComponents() {
  const host = document.createElement('main');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const events: Omit<RemoteEvent, 'sessionId' | 'sequence' | 'type'>[] = [];
  const sessionId = 'chromium-parity';
  const file = { grantId: 'selection', name: 'document.txt', size: 12 };
  const surface = remoteWidgetDom(
    root,
    {
      async mountRemoteWidget() {
        return sessionId;
      },
      async sendRemoteWidget() {},
      onRemoteWidgetFrame() {
        return () => {};
      },
      async readRemoteWidgetAsset() {
        throw new Error('Unexpected image request');
      },
      async runRemoteWidgetComponentAction(id, _nodeId, action) {
        assert(id === sessionId && action === 'pick-files', 'Unexpected component action');
        return { files: [file] };
      },
    },
    sessionId,
    (event) => events.push(event)
  );
  surface.state(true, true);
  let tree: RemoteTree;
  const patch = (...operations: RemoteOperation[]) => {
    tree = applyRemoteFrame(tree, {
      type: 'patch',
      sessionId,
      operations,
      baseRevision: tree.revision,
      revision: tree.revision + 1,
    });
    surface.render(tree);
  };
  const components: RemoteNode[] = REMOTE_COMPONENT_TAGS.map((tag, index) => ({
    id: index + 10,
    tag,
    ...(tag === 'gt-tree-node-item' && { props: { node: { id: 'item', label: 'Item' } } }),
  }));
  const node = (tag: string) => components.find((component) => component.tag === tag)!;
  node('gt-tree').props = {
    nodes: [
      {
        id: 'parent',
        label: 'Parent',
        selectable: true,
        children: [{ id: 'child', label: 'Child' }],
      },
    ],
  };
  node('gt-tree').events = { 'gt-select': 3 };
  node('gt-file-input').events = { 'gt-change': 6 };
  node('gt-select').props = { options: [{ value: 'a', label: 'Option A' }] };
  node('gt-select').children = [
    { id: 5, tag: 'strong', props: { slot: 'option-0' }, text: 'Slotted A' },
  ];
  node('gt-dialog').events = { 'gt-open-change': 4 };
  node('gt-dialog').children = [
    { tag: 'strong', id: 2, props: { slot: 'header' }, text: 'Remote dialog' },
    { tag: 'gt-button', id: 3, events: { click: 5 }, text: 'Inside' },
  ];
  node('gt-transfer-box').props = { items: [{ key: 'a', label: 'A' }], 'model-value': ['a'] };
  // The opt-in also exercises the existing components with an HTML fallback.
  tree = applyRemoteFrame(undefined, {
    type: 'snapshot',
    revision: 1,
    sessionId,
    root: {
      id: 0,
      tag: 'div',
      props: { 'data-ui-components': 'guyantools' },
      children: [{ id: 8, tag: 'button', text: 'Open settings' }, ...components],
    },
    css: '[data-gt-overlay] { visibility: hidden } .patched { color: rgb(9, 21, 33) }',
  });
  surface.render(tree);
  const scoped = () => document.querySelector<HTMLElement>('[data-remote-ui-overlay]');
  try {
    await until(
      () =>
        REMOTE_COMPONENT_TAGS.every((tag) => {
          const el = root.querySelector(tag);
          return el && el.shadowRoot && el.constructor === customElements.get(tag);
        }) || undefined,
      'At least one component did not load from the UI library'
    );
    const treeElement = root.querySelector('gt-tree')!;
    const row = await until(
      () =>
        treeElement.shadowRoot
          ?.querySelector('gt-tree-node-item')
          ?.shadowRoot?.querySelector<HTMLElement>('[part~="row"]') ?? undefined,
      'Tree row'
    );
    row.click();
    assert(
      events.some((event) => event.name === 'gt-select' && event.bindingId === 3),
      'Tree selection did not reach Remote UI'
    );
    const transfer = root.querySelector<HTMLGtTransferBoxElement>('gt-transfer-box')!;
    assert(transfer.modelValue[0] === 'a', 'Transfer box lost its structured value');
    const request = { op: 'invoke', nodeId: node('gt-file-input').id, name: 'open' } as const;
    patch(request);
    await surface.invoke(request);
    assert(
      events.some(
        (event) =>
          event.bindingId === 6 &&
          JSON.stringify(event.detail) === JSON.stringify({ files: [file] })
      ),
      'File selection did not publish its grant'
    );

    const select = root.querySelector('gt-select')!;
    const trigger = select.shadowRoot?.querySelector<HTMLButtonElement>('button');
    assert(trigger, 'Missing select trigger');
    trigger.click();
    const listbox = await until(
      () => scoped()?.shadowRoot?.querySelector('[role="listbox"]') ?? undefined,
      'Select listbox'
    );
    assert(
      listbox.querySelector('strong')?.textContent === 'Slotted A',
      'Missing custom option content'
    );
    patch(
      { op: 'remove', nodeId: 5 },
      {
        op: 'insert',
        parentId: node('gt-select').id,
        index: 0,
        node: { id: 6, tag: 'strong', props: { slot: 'option-0' }, text: 'New option content' },
      }
    );
    await until(
      () => listbox.querySelector('strong')?.textContent === 'New option content' || undefined,
      'Custom option did not update'
    );
    await select.closeOptions();
    await until(() => !listbox.isConnected || undefined, 'Select did not close');

    const opener = root.querySelector('button')!;
    opener.focus();
    patch({ op: 'setProperty', nodeId: node('gt-dialog').id, name: 'open', value: true });
    const portal = await until(() => scoped()?.shadowRoot ?? undefined, 'Dialog portal');
    const panel = portal.querySelector<HTMLElement>('[part="panel"]');
    assert(
      panel && getComputedStyle(panel).visibility === 'visible',
      'Plugin stylesheet reached the host overlay'
    );
    const overlay = portal.querySelector<HTMLElement>('[data-gt-overlay="dialog"]');
    assert(
      overlay && getComputedStyle(overlay).pointerEvents === 'auto',
      'Dialog overlay did not receive pointer input inside the pointer-transparent Remote UI host'
    );
    await until(() => portal.activeElement === panel || undefined, 'Dialog did not take focus');
    const button = await until(
      () =>
        portal.querySelector('gt-button')?.shadowRoot?.querySelector<HTMLButtonElement>('button') ??
        undefined,
      'Dialog button'
    );
    button.click();
    assert(
      events.some((event) => event.bindingId === 5),
      'Portaled button event'
    );
    patch(
      { op: 'remove', nodeId: 3 },
      {
        op: 'insert',
        parentId: node('gt-dialog').id,
        index: 1,
        node: { id: 4, tag: 'p', props: { class: 'patched' }, text: 'Updated while open' },
      }
    );
    const content = portal.querySelector('.patched');
    assert(content?.textContent === 'Updated while open', 'Portal patch did not update the body');
    assert(
      getComputedStyle(content).color === 'rgb(9, 21, 33)',
      'Portal lost the session stylesheet'
    );
    assert(!button.isConnected, 'Removed control survived the patch');
    surface.state(false, false);
    assert(scoped()?.hidden && scoped()?.inert, 'Hidden session left an interactive portal');
    surface.state(true, true);
    content.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        composed: true,
        bubbles: true,
        cancelable: true,
      })
    );
    await until(
      () => !portal.querySelector('[data-gt-overlay="dialog"]') || undefined,
      'Escape did not close the dialog'
    );
    assert(
      events.some((event) => event.bindingId === 4),
      'Dialog did not publish its close event'
    );
    assert(
      !root.querySelector('gt-dialog gt-button'),
      'Closing the dialog resurrected a removed control'
    );
    assert(root.activeElement === opener, 'Dialog did not restore focus');
    return {
      tags: components.length,
      tree: true,
      transfer: true,
      selectSlot: true,
      portal: true,
      fileAction: true,
    };
  } finally {
    surface.dispose();
    host.remove();
    assert(!scoped(), 'Disposed session retained its portal root');
  }
}
