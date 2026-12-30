import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const root = new URL(`../build/win32-${process.arch}/screen-off/`, import.meta.url);
const manifest = JSON.parse(await readFile(new URL('guyantools.plugin.json', root), 'utf8'));
const source = await readFile(new URL(manifest.entry.worker, root));
const { activate } = await import(`data:text/javascript;base64,${source.toString('base64')}`);

const [card] = manifest.contributes.widgets;
const [command] = manifest.contributes.commands;
const widget = {
  widgetId: card.id,
  instanceId: 'test-card',
  ...card.responsiveSizes.narrow,
  trigger: 'action',
};

async function start({ permissions = manifest.permissions, available = true, exitCode = 0 } = {}) {
  const runs = [];
  let handler;
  await activate(
    {
      commands: {
        register: async (id, registered) => {
          assert.equal(id, card.actionId);
          handler = registered;
        },
      },
      lifecycle: { ready: async () => {} },
      process: {
        getStatus: async () => ({ available, configured: false }),
        run: async (input) => {
          runs.push(input);
          return { exitCode };
        },
      },
    },
    { permissions },
    new AbortController().signal
  );
  return { handler, runs };
}

test('only an explicit action on the home card can run the packaged tool', async () => {
  assert.deepEqual(Object.keys(manifest.contributes).sort(), ['commands', 'widgets']);
  assert.equal(manifest.contributes.widgets.length, 1);
  assert.equal(manifest.contributes.commands.length, 1);
  assert.equal(command.visibility, 'widget');
  assert.equal(card.target, 'home');
  assert.equal(card.layout, 'responsive');
  assert.notDeepEqual(card.responsiveSizes.narrow, card.responsiveSizes.wide);
  assert.equal(card.actionLabel, '息屏');
  assert.match(card.actionIconPath, /^M/);
  assert.equal(card.dataCommandId, undefined);

  const { handler, runs } = await start();
  await assert.rejects(handler({ ...widget, trigger: 'load' }));
  await assert.rejects(handler({ ...widget, widgetId: 'another-card' }));
  assert.deepEqual(runs, []);
  assert.deepEqual(await handler(widget), {});
  assert.deepEqual(runs, [{ executableId: 'screen-off', args: [], timeoutMs: 3000 }]);
});

test('a missing grant or unavailable tool leaves display power alone', async () => {
  const denied = await start({ permissions: ['commands.execute'] });
  assert.match((await denied.handler(widget)).message, /运行插件包内 EXE/);
  assert.deepEqual(denied.runs, []);

  const unavailable = await start({ available: false });
  assert.match((await unavailable.handler(widget)).message, /息屏程序不可用/);
  assert.deepEqual(unavailable.runs, []);
});

test('reports a nonzero exit code without claiming success', async () => {
  const { handler } = await start({ exitCode: 1 });
  assert.match((await handler(widget)).message, /息屏请求失败/);
});
