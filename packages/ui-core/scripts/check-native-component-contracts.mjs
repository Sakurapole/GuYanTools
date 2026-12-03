import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const matrix = JSON.parse(fs.readFileSync(path.join(root, 'native-components', 'component-matrix.json'), 'utf8'));
for (const id of matrix.priority.p0) {
  assert.ok(matrix.components[id], `missing contract: ${id}`);
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'native-components', 'fixtures', `${id}.json`), 'utf8'));
  assert.equal(fixture.component, id);
  assert.equal(fixture.version, matrix.version);
  assert.ok(fixture.cases.some((testCase) => testCase.name === 'default'));
  if (matrix.components[id].props.includes('disabled')) {
    assert.ok(fixture.cases.some((testCase) => testCase.name === 'disabled' && testCase.initial.props.disabled === true));
  }
  for (const event of fixture.cases[0].expected.events) assert.ok(matrix.components[id].events.includes(event));
}
console.log(`native component contracts: PASS (${matrix.priority.p0.length} P0 components)`);
