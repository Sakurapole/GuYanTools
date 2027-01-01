import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createPluginMock } from '@guyantools/plugin-sdk';
import { activate } from '../dist/worker.js';

const manifest = JSON.parse(await readFile(new URL('../guyantools.plugin.json', import.meta.url)));
const nodes = (node) => (node ? [node, ...(node.children ?? []).flatMap(nodes)] : []);
const text = (node) =>
  nodes(node)
    .map((n) => n.text ?? '')
    .join('')
    .trim();

async function page(t, permissions = manifest.permissions) {
  const mock = createPluginMock({ pluginId: manifest.id, permissions });
  const controller = new AbortController();
  const calls = [];
  const status = { supported: true, available: false, configured: false, running: [] };
  const autoHotkey = {
    async getStatus() {
      calls.push('status');
      return structuredClone(status);
    },
    async pickInterpreter() {
      calls.push('pick');
      Object.assign(status, { available: true, configured: true, name: 'AutoHotkey64.exe' });
      return structuredClone(status);
    },
    async start(input) {
      calls.push(input);
      status.running = [input.scriptId];
    },
    async stop(id) {
      calls.push(['stop', id]);
      status.running = [];
    },
  };
  t.after(() => {
    controller.abort();
    mock.dispose();
  });
  await activate({ ...mock.api, autoHotkey }, await mock.api.getContext(), controller.signal);
  const sessionId = 'clock-page';
  const send = (message) => mock.dispatchRemote({ ...message, sessionId });
  send({
    type: 'mount',
    version: 1,
    pluginId: manifest.id,
    widgetId: 'page:main',
    instanceId: sessionId,
    width: 430,
    height: 620,
    colSpan: 1,
    rowSpan: 1,
    theme: 'light',
    locale: 'zh',
    interactive: true,
    visible: true,
  });
  const root = () => mock.remoteTree(sessionId)?.root;
  const button = (label) => nodes(root()).find((n) => n.tag === 'button' && text(n) === label);
  let sequence = 0;
  async function waitFor(label) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (text(root()).includes(label) && !button(label)?.props?.disabled) return;
      await delay(10);
    }
    assert.fail('Missing ' + label + ' in ' + text(root()));
  }
  function click(label) {
    const target = button(label);
    assert(target && !target.props?.disabled, label);
    send({
      type: 'event',
      nodeId: target.id,
      bindingId: target.events.click,
      name: 'click',
      sequence: ++sequence,
    });
  }
  return {
    calls,
    button,
    click,
    waitFor,
    visible: (visible) => send({ type: 'visibility', visible, interactive: visible }),
    close: () => send({ type: 'dispose' }),
  };
}

test('ships an unchanged script and requests no generic process or filesystem access', async () => {
  const script = manifest.autoHotkey.scripts.clock;
  assert.deepEqual(manifest.permissions, ['ui.contribute', 'autohotkey.execute', 'system.dialog']);
  assert.equal(
    createHash('sha256')
      .update(await readFile(new URL('../' + script.path, import.meta.url)))
      .digest('hex'),
    script.sha256
  );
});

test('explains missing approval without invoking any AutoHotkey API', async (t) => {
  const ui = await page(t, ['ui.contribute']);
  await ui.waitFor('请在插件详情中允许');
  assert(ui.button('启动热键').props.disabled);
  assert(ui.button('选择解释器').props.disabled);
  assert.deepEqual(ui.calls, []);
});

test('chooses an interpreter, starts only on click and stops on button or page close', async (t) => {
  const ui = await page(t);
  await ui.waitFor('请安装 AutoHotkey');
  assert.deepEqual(ui.calls, ['status']);
  assert(ui.button('启动热键').props.disabled);
  ui.click('选择解释器');
  await ui.waitFor('更换解释器');
  ui.click('启动热键');
  await ui.waitFor('停止热键');
  assert.deepEqual(ui.calls.at(-2), { scriptId: 'clock', args: ['现在'] });
  assert(ui.button('更换解释器').props.disabled);
  ui.visible(false);
  await delay(20);
  const previous = ui.calls.length;
  ui.visible(true);
  await delay(25);
  assert.deepEqual(ui.calls.slice(previous), ['status']);
  ui.click('停止热键');
  await ui.waitFor('启动热键');
  assert.deepEqual(ui.calls.at(-2), ['stop', 'clock']);
  ui.click('启动热键');
  await ui.waitFor('停止热键');
  ui.close();
  assert.deepEqual(ui.calls.at(-1), ['stop', 'clock']);
});
