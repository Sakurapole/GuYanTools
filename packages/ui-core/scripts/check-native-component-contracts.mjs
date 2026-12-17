import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const matrix = JSON.parse(
  fs.readFileSync(path.join(root, 'native-components', 'component-matrix.json'), 'utf8')
);
const tokenSource = JSON.parse(fs.readFileSync(path.join(root, 'tokens', 'tokens.json'), 'utf8'));
const tokenNames = new Set([
  ...Object.keys(tokenSource.base),
  ...Object.values(tokenSource.themes).flatMap((theme) => Object.keys(theme)),
]);
for (const id of matrix.priority.p0) {
  assert.ok(matrix.components[id], `missing design entry: ${id}`);
  assert.deepEqual(Object.keys(matrix.components[id]).sort(), ['tokens', 'visualStates']);
  const fixture = JSON.parse(
    fs.readFileSync(path.join(root, 'native-components', 'fixtures', `${id}.json`), 'utf8')
  );
  assert.deepEqual(Object.keys(fixture).sort(), ['component', 'samples', 'version']);
  assert.equal(fixture.component, id);
  assert.equal(fixture.version, matrix.version);
  for (const visualState of matrix.components[id].visualStates) {
    for (const theme of ['light', 'dark']) {
      const sampleName = `${theme}-${visualState}`;
      assert.ok(
        fixture.samples.some(
          (sample) =>
            sample.name === sampleName &&
            sample.visualState === visualState &&
            sample.theme === theme
        ),
        `${id}: missing ${sampleName} design sample`
      );
    }
  }
  assert.ok(fixture.samples.every((sample) => typeof sample.visualState === 'string'));
  assert.ok(fixture.samples.every((sample) => Array.isArray(sample.tokenRefs)));
  assert.ok(
    fixture.samples.every(
      (sample) => Object.keys(sample).sort().join(',') === 'name,theme,tokenRefs,visualState'
    )
  );
  assert.ok(
    !Object.hasOwn(fixture, 'actions'),
    'design fixtures must not prescribe framework interactions'
  );
  for (const forbidden of ['expected', 'events', 'focus', 'accessibility'])
    assert.ok(
      !Object.hasOwn(fixture.samples[0], forbidden),
      'shared design samples must not assert behavior or framework accessibility'
    );
  for (const sample of fixture.samples) {
    assert.ok(['light', 'dark'].includes(sample.theme), `${id}/${sample.name}: unknown theme`);
    assert.ok(
      matrix.components[id].visualStates.includes(sample.visualState),
      `${id}/${sample.name}: unknown visual state`
    );
    for (const token of sample.tokenRefs) {
      assert.ok(
        matrix.components[id].tokens.includes(token),
        `${id}/${sample.name}: undeclared token ${token}`
      );
      assert.ok(tokenNames.has(token), `${id}/${sample.name}: unknown source token ${token}`);
    }
  }
}
console.log(`native component contracts: PASS (${matrix.priority.p0.length} P0 components)`);
