import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scan } from './source.mjs';
import { readPolicy, checkPolicy } from './capability.mjs';
import { artifacts, checkArtifacts, boundaryReport } from './boundary.mjs';

const policy = readPolicy();
const { inventory } = scan();

test('capability matrix covers every Web Component exactly once', () => {
  checkPolicy(
    policy,
    inventory.map((component) => component.tag)
  );
  assert.equal(inventory.length, 60);
  assert.deepEqual(
    Object.fromEntries(Object.entries(boundaryReport(inventory, policy).counts).sort()),
    { blocked: 2, 'constrained-generated': 9, 'contract-only': 10, 'native-required': 39 }
  );
});

test('generated tier stays limited to the registered nine adapters', () => {
  const generated = inventory.filter((component) => component.status === 'constrained-generated');
  assert.deepEqual(
    generated.map((component) => component.tag),
    [
      'gt-button',
      'gt-card',
      'gt-checkbox',
      'gt-icon-button',
      'gt-panel-header',
      'gt-radio',
      'gt-setting-row',
      'gt-switch',
      'gt-toolbar',
    ]
  );
  assert.ok(generated.every((component) => component.gaps.length === 0));
  assert.ok(
    inventory.find((component) => component.tag === 'gt-input').gaps.includes('IME_REQUIRED')
  );
  assert.ok(
    inventory
      .find((component) => component.tag === 'gt-menu')
      .gaps.includes('POPUP_LIFECYCLE_REQUIRED')
  );
  const native = inventory.filter((component) => component.status === 'native-required');
  assert.equal(native.length, 39);
  assert.ok(
    native.every((component) =>
      Object.values(component.backends).every((state) => state === 'ready')
    )
  );
  assert.ok(native.every((component) => component.promotion === 'native-candidate'));
  assert.ok(
    inventory
      .filter((component) => component.status === 'blocked')
      .every((component) => component.promotion === 'gallery-only')
  );
});

test('full contracts preserve slots, dependencies, methods and opaque gaps', () => {
  const button = inventory.find((component) => component.tag === 'gt-button');
  assert.deepEqual(
    button.slots.map((slot) => slot.name),
    ['prefix', '', 'suffix']
  );
  const color = inventory.find((component) => component.tag === 'gt-color-picker');
  assert.deepEqual(color.dependencies, ['gt-input']);
  assert.equal(color.dependencyStatus['gt-input'], 'native-required');
  const file = inventory.find((component) => component.tag === 'gt-file-input');
  assert.ok(file.methods.some((method) => method.name === 'getInput'));
  assert.ok(file.gaps.includes('OPAQUE_TYPE'));
  const tree = inventory.find((component) => component.tag === 'gt-tree');
  assert.ok(tree.parts.includes('nodes'));
  assert.ok(tree.dependencies.includes('gt-tree-node-item'));
});

test('checked-in boundary artifacts are deterministic and current', () => {
  checkArtifacts(artifacts(inventory, policy));
});
