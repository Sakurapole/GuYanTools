import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const core = resolve(root, '../ui-core/src/components');
const stories = resolve(dirname(fileURLToPath(import.meta.url)));

const coreTags = readdirSync(core)
  .filter((entry) => entry.startsWith('gt-'))
  .sort();
const storyTags = readdirSync(stories)
  .filter((entry) => entry.endsWith('.stories.ts'))
  .flatMap((file) => {
    const source = readFileSync(resolve(stories, file), 'utf8');
    return [...source.matchAll(/renderElement\(\s*['"](gt-[a-z0-9-]+)/g)].map((match) => match[1]);
  })
  .sort();

test('every ui-core component has at least one Storybook story', () => {
  assert.deepEqual([...new Set(storyTags)], coreTags);
});

test('stories use property assignment for complex custom-element data', () => {
  const source = readdirSync(stories)
    .filter((file) => file.endsWith('.stories.ts'))
    .map((file) => readFileSync(resolve(stories, file), 'utf8'))
    .join('\n');
  assert.match(source, /options:/);
  assert.match(source, /nodes:/);
  assert.match(source, /items:/);
  assert.match(source, /renderElement\(/);
});
