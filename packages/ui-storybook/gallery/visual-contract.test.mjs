import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';

const { cardSlotPresence, panelHeaderActionPresence, toolbarSlotFor, toolbarSlotGroups } =
  createRequire(import.meta.url)('./visual-contract.cjs');

test('Card empty heading and footer have no corresponding slot', () => {
  assert.deepEqual(cardSlotPresence({ heading: '', description: 'Body', footer: '' }), {
    header: false,
    body: true,
    footer: false,
  });
});

test('PanelHeader empty actionLabel has no action control', () => {
  assert.equal(panelHeaderActionPresence({ actionLabel: '' }), false);
  assert.equal(panelHeaderActionPresence({ actionLabel: 'Add' }), true);
});

test('Toolbar defaults first item to leading and later items to trailing', () => {
  const items = [
    { id: 'new' },
    { id: 'refresh' },
    { id: 'help', slot: 'main' },
    { id: 'close', slot: 'leading' },
  ];
  assert.equal(toolbarSlotFor(items[0], 0), 'leading');
  assert.equal(toolbarSlotFor(items[1], 1), 'trailing');
  assert.deepEqual(toolbarSlotGroups(items), {
    leading: [{ id: 'new' }, { id: 'close', slot: 'leading' }],
    main: [{ id: 'help', slot: 'main' }],
    trailing: [{ id: 'refresh' }],
  });
  assert.equal(toolbarSlotGroups([{ id: 'disabled', disabled: true }]).leading[0].disabled, true);
});

test('Toolbar rejects unsupported slot names', () => {
  assert.throws(() => toolbarSlotFor({ id: 'bad', slot: 'footer' }, 0), /Unsupported toolbar slot/);
});
