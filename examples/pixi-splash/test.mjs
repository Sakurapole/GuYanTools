import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { validatePlugin } from '../../packages/plugin-cli/dist/index.js';

const root = path.resolve(process.argv[2] || path.join(import.meta.dirname, 'dist'));
const keys = ['prism', 'ink', 'velocity', 'eclipse', 'coast', 'abyss'];

test('the preview lists all six standalone plugins in order', async () => {
  const page = await readFile(path.join(root, 'index.html'), 'utf8');
  const choices = Array.from(page.matchAll(/<button value="([^"]+)"/g), (match) => match[1]);
  assert.deepEqual(choices, keys);
});

for (const key of keys) {
  test(key + ' has a local splash entry and only the UI permission', async () => {
    const dir = path.join(root, key);
    const manifest = await validatePlugin(dir);
    assert.deepEqual(manifest.permissions, ['ui.contribute']);
    assert.equal(manifest.id, 'org.example.splash-' + key);
    assert.equal(manifest.contributes.splashAnimations.length, 1);
    const [animation] = manifest.contributes.splashAnimations;
    assert.equal(animation.id, manifest.id + '.main');
    const entry = path.join(dir, animation.entry);
    const html = await readFile(entry, 'utf8');
    assert.ok(html.includes('class="' + key + '"'));
    assert.match(html, /src="splash\.js"/);
    assert.match(html, /href="style\.css"/);
    for (const asset of ['style.css', 'splash.js', 'gy.png']) {
      assert.ok((await readFile(path.join(path.dirname(entry), asset))).length > 0);
    }
  });
}
