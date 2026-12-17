import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readdirSync } from 'node:fs';
import { once } from 'node:events';
import { validControl, stories, updateProps } from './catalog.mjs';
import { webLink } from './native.mjs';
import { start } from './serve.mjs';

test('Gallery covers the full custom element catalog plus native Text', () => {
  const tags = readdirSync(new URL('../../ui-core/src/components/', import.meta.url)).filter((x) =>
    x.startsWith('gt-')
  );
  assert.deepEqual(stories.map((s) => s.tag).sort(), [...tags, 'span'].sort());
  for (const story of stories) {
    assert.ok(story.title && story.group);
    assert.deepEqual(JSON.parse(JSON.stringify(story.props)), story.props);
  }
});
test('controlled popup state matches the Web API', () => {
  for (const [component, prop] of [
    ['menu', 'visible'],
    ['popup-surface', 'modelValue'],
  ]) {
    const props = structuredClone(stories.find((s) => s.id === component).props);
    updateProps(component, props, 'open', false);
    assert.equal(props[prop], false);
  }
});

test('localhost session accepts only known renderers and stories, cleans up on disconnect', async (t) => {
  const builds = [];
  const server = start(0, async (kit) => {
    builds.push(kit);
    throw Error('fixture');
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const ac = new AbortController();
  const stream = await fetch(base + '/events', { signal: ac.signal });
  const reader = stream.body.getReader();
  const read = async () =>
    JSON.parse(
      new TextDecoder()
        .decode((await reader.read()).value)
        .split('\n')[0]
        .slice(6)
    );
  const { session } = await read();
  const post = async (data, token = session) =>
    (
      await fetch(base + '/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gallery-session': token },
        body: JSON.stringify(data),
      })
    ).status;
  assert.equal(await post({ type: 'open', kit: 'gpui' }, 'bad'), 403);
  assert.equal(await post({ type: 'open', kit: 'unknown' }), 400);
  assert.equal(
    await post({ type: 'story', component: 'other', revision: 4, dark: false, props: {} }),
    400
  );
  assert.equal(
    await post({ type: 'story', component: 'tabs', revision: 2, dark: false, props: {} }),
    204
  );
  assert.equal(await post({ type: 'open', kit: 'slint' }), 204);
  assert.deepEqual(builds, ['slint']);
  assert.equal((await read()).state, 'building');
  assert.equal((await fetch(base + '/serve.mjs')).status, 404);
  assert.equal(
    (await fetch(base + '/', { headers: { origin: 'https://example.com' } })).status,
    403
  );
  ac.abort();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await post({ type: 'open', kit: 'gpui' }), 403);
});

test('only web URLs can open from a native link', () => {
  assert.equal(webLink('https://example.com/help'), 'https://example.com/help');
  assert.equal(webLink('file:///example.txt'), undefined);
  assert.equal(webLink('not a link'), undefined);
});

test('control validation accepts catalog defaults and rejects invalid complex rows', () => {
  for (const story of stories)
    for (const [key, value] of Object.entries(story.props))
      assert.ok(validControl(story, key, value), story.id + '.' + key);
  const story = (id) => stories.find((s) => s.id === id);
  assert.equal(validControl(story('select'), 'options', [null]), false);
  assert.equal(
    validControl(story('tree'), 'nodes', [{ id: '1', label: 'A', children: [null] }]),
    false
  );
  assert.equal(validControl(story('time-picker'), 'minuteStep', 0), false);
});
