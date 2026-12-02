import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findLegacySelectors } from './ui-migration-inventory.mjs';

test('reports multiline and nested legacy selectors but ignores tokens, comments and copy', () => {
  const css = `/* .ui-button__label { } */
.actions {
  color: var(--ui-button-primary-text);
  :deep(.ui-button__label),
  .button.ui-icon-button--active { display: flex; }
  &::before { content: '.ui-button'; }
}
gt-button::part(label) { color: inherit; }`;
  const entries = findLegacySelectors(css);
  assert.equal(entries.length, 1);
  assert.match(entries[0].selector, /ui-button__label/);
  assert.match(entries[0].selector, /ui-icon-button--active/);
  assert.equal(entries[0].line, 4);
});

test('rejects old classes in selector functions and accepts public host/parts', () => {
  assert.equal(findLegacySelectors(':is(.ui-input, .ui-select-trigger) { height: 30px; }').length, 1);
  assert.deepEqual(findLegacySelectors('gt-input:focus-within, gt-select::part(trigger) { color: red; }'), []);
});
