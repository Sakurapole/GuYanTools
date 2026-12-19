// Exercise each real native process, including switching stories without reopening its window.
import { compile } from './native.mjs';
import { generatedStories, kits, stories } from './catalog.mjs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { strict as assert } from 'node:assert';

// These checks cover the transport and shared reducer. Per-kit tests exercise hit targets and rendering.
const checks = {
  button: ['activate', null, 'gt-click', { disabled: false }],
  'icon-button': ['activate', null, 'gt-click', { disabled: false }],
  checkbox: ['activate', null, 'gt-change', { checked: false, indeterminate: false }],
  switch: ['activate', null, 'gt-change', { checked: false }],
  'setting-row': ['activate', null, 'gt-change', { checked: false }],
  toolbar: ['child', 0, 'gt-click', { disabled: false, id: 'new' }],
  'panel-header': ['child', 0, 'gt-click', { disabled: false }],
  card: null,
  radio: ['activate', null, 'gt-change', { checked: true, value: 'standard' }],
  input: ['input', '工作区', 'gt-input', { value: '工作区' }],
  textarea: ['change', 'one\ntwo', 'gt-change', { value: 'one\ntwo' }],
  tabs: ['change', 'activity', 'gt-change', { value: 'activity' }],
  select: ['change', 'compact', 'gt-change', { value: 'compact' }],
  range: ['change', 52, 'gt-change', { value: 50 }],
  'slider-field': ['change', 500, 'gt-change', { value: 100 }],
  'date-picker': ['change', '2026-12-16', 'gt-change', { value: '2026-12-16' }],
  'time-picker': ['change', '18:45', 'gt-change', { value: '18:45' }],
  'color-picker': ['change', '#22c55e', 'gt-change', { value: '#22c55e' }],
  disclosure: ['activate', null, 'gt-open-change', { open: false }],
  dialog: ['close', 'escape', 'gt-open-change', { open: false, reason: 'escape' }],
  'expandable-card': ['activate', null, 'gt-expanded-change', { expanded: true }],
  'transfer-box': ['transfer-add-all', null, 'gt-change', { value: ['two', 'one', 'four'] }],
  tree: ['toggle', 'root', 'gt-expanded-change', { value: [] }],
  'command-palette': ['activate', 'sync', 'gt-activate', { id: 'sync' }],
  'toast-stack': ['dismiss', '1', 'gt-dismiss', { id: '1', undo: false }],
  'reorder-list': [
    'reorder',
    { from: 0, to: 2 },
    'gt-reorder',
    { from: 0, to: 2, id: 'file', order: ['sync', 'search', 'file', 'add', 'star'] },
  ],
};
const selected = process.argv.slice(2);
for (const kit of selected.length ? selected : Object.keys(kits)) {
  const exe = await compile(kit);
  const child = spawn(exe, ['--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const exit = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let revision = 0;
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
  async function expect(name, component) {
    const timer = setTimeout(() => child.kill(), 15000);
    try {
      for (;;) {
        const line = await lines.next();
        assert.ok(!line.done, kit + ' exited during ' + component + ' / ' + name);
        if (!line.value.startsWith('{')) continue;
        const msg = JSON.parse(line.value);
        if (msg.revision !== revision) continue;
        assert.equal(msg.component, component);
        if ((msg.name ?? msg.type) === name) return msg;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  try {
    for (const dark of [false, true])
      for (const story of stories) {
        send({ component: story.id, dark, revision: ++revision, props: story.props });
        await expect('loaded', story.id);
        // Wait a frame so switching stories does not skip the render loop entirely.
        await new Promise((resolve) => setTimeout(resolve, 48));
        if (story.id === 'menu') {
          // These actions must not emit a leaf click until the final selection.
          const more = story.props.items.findIndex((row) => row.id === 'other');
          const food = story.props.items[more].children.findIndex((row) => row.id === 'food');
          send({ type: 'action', name: 'menu-hover', value: [0, more] });
          await new Promise((resolve) => setTimeout(resolve, 48));
          send({ type: 'action', name: 'menu-pick', value: [1, food] });
          await new Promise((resolve) => setTimeout(resolve, 48));
          send({ type: 'action', name: 'menu-key', value: 'Enter' });
          const picked = await expect('gt-click', story.id);
          assert.deepEqual(picked.detail, { id: 'pie', disabled: false }, kit + ' / menu');
          const closed = await expect('gt-close', story.id);
          assert.deepEqual(closed.detail, { reason: 'select' });
          assert.equal(closed.props.visible, false);
          assert.deepEqual(closed.props.menuPath, []);
        }
        if (checks[story.id] && !['card', 'toolbar', 'panel-header'].includes(story.id)) {
          const [name, value, expected, detail] = checks[story.id];
          send({ type: 'action', name, value });
          const msg = await expect(expected, story.id);
          assert.deepEqual(msg.detail, detail, kit + ' / ' + story.id);
          if (story.id === 'switch') assert.equal(msg.props.checked, false);
        }
      }
    for (const dark of [false, true]) {
      for (const component of generatedStories) {
        const props = stories.find((s) => s.id === component).props;
        send({ component, props, dark, implementation: 'generated', revision: ++revision });
        assert.equal((await expect('loaded', component)).implementation, 'generated');
        await new Promise((resolve) => setTimeout(resolve, 64));
        let nextProps = props;
        if (checks[component]) {
          const [name, value, expected, detail] = checks[component];
          send({ type: 'action', name, value });
          const event = await expect(expected, component);
          assert.equal(event.implementation, 'generated');
          assert.deepEqual(event.detail, detail);
          nextProps = event.props;
        }
        send({
          component,
          props: nextProps,
          dark,
          implementation: 'manual',
          revision: ++revision,
        });
        assert.equal((await expect('loaded', component)).implementation, 'manual');
      }
    }
    child.stdin.end();
    const timeout = setTimeout(() => child.kill(), 5000);
    const [code] = await exit;
    clearTimeout(timeout);
    assert.equal(code, 0, kit + ' did not exit cleanly');
    console.log(
      kit,
      revision,
      'story loads,',
      (Object.keys(checks).length + 2 + generatedStories.length) * 2,
      'events and stdin EOF passed'
    );
  } finally {
    if (child.exitCode === null) child.kill();
  }
}
