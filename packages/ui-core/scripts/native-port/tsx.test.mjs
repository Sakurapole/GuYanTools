import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { MockDocument } from '@stencil/core/mock-doc';
import { bindingsFor, mountSlots } from './composition.mjs';
import { parseTemplate, validateBindings } from './tsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const sourceOf = (tag) =>
  readFileSync(resolve(here, '../../src/components', tag, `${tag}.tsx`), 'utf8');
const slot = (node, name) =>
  node.children.find((child) => child.tag === 'slot' && child.slot === name);

function customSource(body) {
  return `export class TestPort {
  disabled = false;
  actionLabel = "Add";
  value = "Value";
  render() {
    return <Host>${body}</Host>;
  }
}`;
}

test('parses the current gt-card template and keeps parts, slots, and hidden dependencies', () => {
  const template = parseTemplate('gt-card', sourceOf('gt-card'));
  assert.equal(template.tag, 'article');
  assert.equal(template.part, 'base');
  assert.deepEqual(
    template.children.map((child) => child.part),
    ['header', 'body', 'footer']
  );
  assert.deepEqual(template.children[0].hidden, { field: 'hasHeader', not: true });
  assert.deepEqual(template.children[2].hidden, { field: 'hasFooter', not: true });
  assert.ok(slot(template.children[0], 'header'));
  assert.ok(slot(template.children[1], ''));
  assert.ok(slot(template.children[2], 'footer'));
  assert.deepEqual(validateBindings(template, bindingsFor('gt-card'), ['gt-button']), []);
});

test('parses the current gt-toolbar template and uses an explicit default slot', () => {
  const template = parseTemplate('gt-toolbar', sourceOf('gt-toolbar'));
  assert.equal(template.tag, 'div');
  assert.equal(template.part, 'base');
  assert.deepEqual(
    template.children.map((child) => [child.part, child.hidden]),
    [
      ['leading', { field: 'slots.leading', not: true }],
      ['main', undefined],
      ['trailing', { field: 'slots.trailing', not: true }],
    ]
  );
  assert.deepEqual(
    template.children.map((child) => child.children[0].slot),
    ['leading', '', 'trailing']
  );
  assert.deepEqual(validateBindings(template, bindingsFor('gt-toolbar'), ['gt-button']), [
    'gt-button',
  ]);
});

test('parses the current gt-panel-header template and the subtitle condition', () => {
  const template = parseTemplate('gt-panel-header', sourceOf('gt-panel-header'));
  const text = template.children[0];
  assert.equal(template.tag, 'header');
  assert.equal(template.part, 'base');
  assert.deepEqual(text.children[0], {
    tag: 'h3',
    children: [],
    part: 'title',
    text: 'heading',
  });
  assert.deepEqual(text.children[1], {
    tag: 'p',
    children: [],
    part: 'subtitle',
    text: 'subtitle',
    when: 'subtitle',
  });
  assert.deepEqual(validateBindings(template, bindingsFor('gt-panel-header'), ['gt-button']), [
    'gt-button',
  ]);
});

test('compiles an inline registered gt-button to the same safe button binding', () => {
  const template = parseTemplate(
    'gt-test',
    customSource(
      '<gt-panel-header><gt-button slot="actions" size="sm" disabled={this.disabled}>{this.actionLabel}</gt-button></gt-panel-header>'
    )
  );
  const button = template.children[0];
  assert.deepEqual(button, {
    tag: 'gt-button',
    children: [],
    slot: 'actions',
    attrs: { size: 'sm', disabled: { field: 'disabled' } },
    kind: 'button',
    field: 'actionLabel',
  });
  assert.deepEqual(validateBindings(template, {}, ['gt-panel-header', 'gt-button']), [
    'gt-panel-header',
    'gt-button',
  ]);
});

test('rejects recursive, dynamic, duplicate-slot, and unsafe structures', () => {
  assert.throws(
    () => parseTemplate('gt-test', customSource('<gt-test>{this.value}</gt-test>')),
    /recursive template/
  );
  assert.throws(
    () => parseTemplate('gt-test', customSource('{this.value}')),
    /dynamic JSX structure/
  );
  assert.throws(
    () =>
      parseTemplate(
        'gt-test',
        customSource('<gt-button disabled={this.items[0].disabled}>{this.value}</gt-button>')
      ),
    /safe this.field/
  );
  assert.throws(
    () =>
      parseTemplate(
        'gt-test',
        customSource('<div><slot name="actions" /><slot name="actions" /></div>')
      ),
    /Duplicate slot/
  );
  assert.throws(
    () => parseTemplate('gt-test', customSource('<slot name={this.slot} />')),
    /Expected static slot name/
  );
  assert.throws(
    () => parseTemplate('gt-test', customSource('<gt-button {...this.props} />')),
    /spread or namespaced/
  );
});

test('validateBindings rejects an unregistered composition dependency', () => {
  const template = parseTemplate('gt-panel-header', sourceOf('gt-panel-header'));
  assert.throws(
    () => validateBindings(template, bindingsFor('gt-panel-header'), []),
    /Unregistered child component: gt-button/
  );
});

test('mountSlots omits empty optional card and panel content', () => {
  const cardDocument = new MockDocument();
  const card = cardDocument.createElement('gt-card');
  mountSlots(card, { heading: '', description: 'Body', footer: '' }, bindingsFor('gt-card'));
  assert.equal(card.children.length, 1);
  assert.equal(card.firstElementChild.localName, 'span');
  assert.equal(card.firstElementChild.dataset.portField, 'description');
  assert.equal(card.firstElementChild.getAttribute('slot'), null);

  const panelDocument = new MockDocument();
  const panel = panelDocument.createElement('gt-panel-header');
  mountSlots(panel, { actionLabel: '' }, bindingsFor('gt-panel-header'));
  assert.equal(panel.children.length, 0);
});

test('mountSlots assigns toolbar positions and marks wrappers and real buttons', () => {
  const document = new MockDocument();
  const host = document.createElement('gt-toolbar');
  mountSlots(host, { items: [{ label: 'First' }, { label: 'Second' }] }, bindingsFor('gt-toolbar'));
  assert.deepEqual(
    Array.from(host.children).map((child) => [child.localName, child.getAttribute('slot')]),
    [
      ['span', 'leading'],
      ['span', 'trailing'],
    ]
  );
  const first = host.children[0].firstElementChild;
  const second = host.children[1].firstElementChild;
  for (const [button, index] of [
    [first, '0'],
    [second, '1'],
  ]) {
    assert.equal(button.localName, 'gt-button');
    assert.equal(button.dataset.portField, 'items');
    assert.equal(button.dataset.portIndex, index);
    assert.equal(button.size, 'sm');
    assert.equal(button.variant, 'secondary');
  }

  mountSlots(
    host,
    {
      items: [
        { label: 'Leading', slot: 'leading' },
        { label: 'Main', slot: 'main', disabled: true },
        { label: 'Trailing', slot: 'trailing' },
      ],
    },
    bindingsFor('gt-toolbar')
  );
  const buttons = Array.from(host.querySelectorAll('gt-button'));
  assert.deepEqual(
    Array.from(host.children).map((child) => child.getAttribute('slot')),
    ['leading', null, 'trailing']
  );
  assert.equal(buttons[1].getAttribute('slot'), null);
  assert.equal(buttons[1].disabled, true);
  assert.equal(buttons[1].dataset.portIndex, '1');
});

test('mountSlots wraps named panel actions without making the button contents', () => {
  const document = new MockDocument();
  const host = document.createElement('gt-panel-header');
  mountSlots(host, { actionLabel: 'Add' }, bindingsFor('gt-panel-header'));
  assert.equal(host.children.length, 1);
  const wrapper = host.firstElementChild;
  const button = wrapper.firstElementChild;
  assert.equal(wrapper.localName, 'span');
  assert.equal(wrapper.getAttribute('slot'), 'actions');
  assert.equal(wrapper.dataset.portField, 'actionLabel');
  assert.equal(button.localName, 'gt-button');
  assert.equal(button.dataset.portField, 'actionLabel');
  assert.equal(button.size, 'sm');
  assert.equal(button.variant, 'secondary');
});
