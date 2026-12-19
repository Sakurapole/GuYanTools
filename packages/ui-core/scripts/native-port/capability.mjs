import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { profiles } from './matrix.mjs';

const read = (name) =>
  fs.readFileSync(new URL('../../native-components/' + name, import.meta.url), 'utf8');
const { priority } = JSON.parse(read('component-matrix.json'));
const schema = JSON.parse(read('capability-matrix.schema.json'));
const fields = schema.$defs.policy.properties;
export const backends = fields.backends.required;
export const statuses = fields.status.enum;
export const generated = 'constrained-generated';

// JSON.parse alone would silently keep only the last policy for a duplicate key.
export function readPolicy(text = read('capability-matrix.json')) {
  const policy = JSON.parse(text);
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const seen = new Set();
      for (const prop of node.properties) {
        const key = prop.name.text;
        assert.ok(!seen.has(key), 'Duplicate policy key: ' + key);
        seen.add(key);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ts.parseJsonText('capability-matrix.json', text));
  return policy;
}

function keys(value, allowed, where) {
  assert.ok(
    value && typeof value === 'object' && !Array.isArray(value),
    where + ': expected object'
  );
  for (const key of Object.keys(value))
    assert.ok(Object.hasOwn(allowed, key), where + ': unexpected ' + key);
}

export function checkPolicy(matrix, tags, adapters = profiles) {
  keys(matrix, schema.properties, 'matrix');
  assert.match(matrix.version, new RegExp(schema.properties.version.pattern));
  const { components } = matrix;
  assert.deepEqual(
    Object.keys(components).sort(),
    [...tags].sort(),
    'Matrix must exactly cover the Web catalog'
  );
  const generatedTags = [];
  for (const [tag, spec] of Object.entries(components)) {
    assert.match(tag, /^gt-[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
    keys(spec, fields, tag);
    assert.ok(statuses.includes(spec.status), tag + ': unknown status');
    assert.ok(fields.promotion.enum.includes(spec.promotion), tag + ': unknown promotion');
    if (spec.promotion === 'production') {
      assert.ok(
        spec.status === 'constrained-generated' || spec.status === 'native-required',
        tag + ': production promotion requires a renderable tier'
      );
      assert.ok(
        spec.backends &&
          backends.every((backend) => ['generated', 'ready'].includes(spec.backends[backend])),
        tag + ': production promotion requires all backends ready'
      );
    }
    assert.match(spec.family, new RegExp(fields.family.pattern));
    if (spec.status === generated) {
      generatedTags.push(tag);
      assert.equal(adapters[tag]?.family, spec.family, tag + ': missing or mismatched adapter');
    }
    if (spec.status === 'native-required' || spec.status === 'blocked') {
      assert.ok(
        Array.isArray(spec.gaps) &&
          spec.gaps.length &&
          new Set(spec.gaps).size === spec.gaps.length,
        tag + ': missing or duplicate gaps'
      );
      for (const code of spec.gaps) assert.match(code, new RegExp(fields.gaps.items.pattern));
    } else assert.equal(spec.gaps, undefined, tag + ': unexpected gaps');
    if (spec.status === 'blocked') {
      for (const key of ['reason', 'unblock', 'review'])
        assert.ok(typeof spec[key] === 'string' && spec[key].trim(), tag + ': missing ' + key);
      assert.match(spec.review, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(
        new Date(spec.review).toISOString().slice(0, 10),
        spec.review,
        tag + ': invalid review date'
      );
    } else
      for (const key of ['reason', 'unblock', 'review'])
        assert.equal(spec[key], undefined, tag + ': unexpected ' + key);
    if (Object.hasOwn(spec, 'backends')) {
      assert.equal(
        spec.status,
        'native-required',
        tag + ': only native adapters can override backend state'
      );
      keys(spec.backends, fields.backends.properties, tag);
      for (const kit of backends)
        assert.ok(
          fields.backends.properties[kit].enum.includes(spec.backends[kit]),
          tag + ': invalid backend state for ' + kit
        );
    }
  }
  assert.deepEqual(
    generatedTags.sort(),
    Object.keys(adapters).sort(),
    'Unapproved sampling adapter'
  );
}

export function policyFor(tag, policy) {
  const spec = policy.components[tag];
  const tier = Object.keys(priority).find((p) => priority[p].includes(tag.slice(3))) ?? 'backlog';
  const state = {
    'contract-only': 'contract-only',
    [generated]: 'generated',
    'native-required': 'skeleton',
    blocked: 'blocked',
  }[spec.status];
  const tests = {
    'contract-only': ['contract'],
    [generated]: ['contract', 'generator', 'native-input', 'visual'],
    'native-required': ['contract', 'reducer', 'native-input', 'visual', 'fallback'],
    blocked: ['contract', 'rejection'],
  };
  return {
    ...spec,
    priority: tier,
    backends: spec.backends ?? Object.fromEntries(backends.map((b) => [b, state])),
    tests: tests[spec.status],
  };
}

export function resolveDependencies(inventory) {
  const byTag = new Map(inventory.map((c) => [c.tag, c]));
  function reaches(tag, target, seen = new Set()) {
    if (tag === target) return true;
    if (seen.has(tag)) return false;
    seen.add(tag);
    return byTag.get(tag)?.dependencies.some((child) => reaches(child, target, seen)) ?? false;
  }
  for (const c of inventory) {
    const gaps = new Set(c.gaps);
    c.dependencyStatus = Object.fromEntries(
      c.dependencies.map((tag) => {
        const child = byTag.get(tag);
        if (!child) gaps.add('UNREGISTERED_COMPONENT');
        if (child?.status === 'blocked') gaps.add('BLOCKED_DEPENDENCY');
        if (reaches(tag, c.tag)) gaps.add('RECURSIVE_COMPONENT');
        if (c.status === generated)
          assert.equal(child?.status, generated, c.tag + ': unapproved dependency ' + tag);
        return [tag, child?.status ?? 'unknown'];
      })
    );
    c.gaps = [...gaps].sort();
    if (c.status === generated)
      assert.equal(c.gaps.length, 0, c.tag + ': unsupported capabilities ' + c.gaps.join(', '));
  }
}
