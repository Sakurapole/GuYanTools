import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createPluginMock } from '@guyantools/plugin-sdk';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('guyantools.plugin.json', root), 'utf8'));
const bundle = await readFile(new URL(manifest.entry.worker, root));
const { activate } = await import('data:text/javascript;base64,' + bundle.toString('base64'));

const flatten = (node) => (node ? [node, ...(node.children ?? []).flatMap(flatten)] : []);
const text = (node) =>
  flatten(node)
    .map((child) => child.text ?? '')
    .join('');

async function fixture(t, configure = () => {}, supportsContextMenu = true) {
  const mock = createPluginMock({ pluginId: manifest.id, permissions: manifest.permissions });
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    mock.dispose();
  });
  const calls = [];
  const copied = [];
  const notifications = [];
  const inAppNotifications = [];
  const frameErrors = [];
  const state = {
    settings: {
      directory: '',
      parallel: 3,
      connections: 4,
      limit_kib: 0,
      retries: 2,
      timeout_seconds: 30,
      start_on_add: false,
      schedule: { enabled: false, start_minute: 1320, end_minute: 420 },
    },
    held: false,
    schedule_open: true,
    sequence: 0,
    tasks: Array.from({ length: 31 }, (_, index) => ({
      id: String(index),
      name: 'archive-' + index + '.zip',
      directory: 'C:/Downloads',
      url: 'https://example.com/archive-' + index + '.zip',
      total: 1024,
      received: 256,
      resumable: true,
      speed: 0,
      connections: 0,
      attempt: 0,
      error: '',
      status: index === 0 ? 'Failed' : 'Paused',
    })),
  };
  configure(state);
  const coreListeners = new Set();
  const api = {
    ...mock.api,
    system: {
      ...mock.api.system,
      async showNotification(payload) {
        notifications.push(payload);
      },
      async showInAppNotification(payload) {
        inAppNotifications.push(payload);
      },
      async writeClipboardText(link) {
        await mock.api.system.writeClipboardText(link);
        copied.push(link);
      },
    },
    remoteUI: {
      ...mock.api.remoteUI,
      async send(frame) {
        if (frame.type === 'error') frameErrors.push(frame.message);
        try {
          await mock.api.remoteUI.send(frame);
        } catch (error) {
          frameErrors.push(String(error));
          throw error;
        }
      },
    },
    files: {
      ...mock.api.files,
      pickDirectoryGrant: async () => ({ id: 'output', rootPath: 'C:/Downloads' }),
    },
    nativeCore: {
      onEvent(listener) {
        coreListeners.add(listener);
        return () => coreListeners.delete(listener);
      },
      async invoke(method, payload) {
        calls.push(structuredClone({ method, payload }));
        if (method === 'download.queue.get') return structuredClone(state);
        if (method === 'download.settings.update') {
          const { directoryGrantId, clear_directory, ...patch } = payload;
          Object.assign(state.settings, patch);
          if (directoryGrantId) state.settings.directory = 'C:/Downloads';
          if (clear_directory) state.settings.directory = '';
          return structuredClone(state.settings);
        }
        if (method === 'download.task.add') return { added: 2, skipped: 0 };
        if (method === 'download.task.start') {
          state.tasks[0].status = 'Downloading';
          return { changed: 1 };
        }
        if (method === 'download.task.reveal') return null;
        if (method === 'download.task.remove') {
          state.tasks = state.tasks.filter((task) => !payload.task_ids.includes(task.id));
          return { changed: payload.task_ids.length, cleanup_failed: 0 };
        }
        throw new Error('Unexpected call: ' + method);
      },
    },
  };
  await activate(
    api,
    { ...(await api.getContext()), runtime: manifest.runtime },
    controller.signal
  );
  const sessionId = 'download-page';
  mock.dispatchRemote({
    type: 'mount',
    version: 1,
    sessionId,
    instanceId: sessionId,
    widgetId: 'page:main',
    pluginId: manifest.id,
    width: 900,
    height: 600,
    colSpan: 1,
    rowSpan: 1,
    visible: true,
    interactive: true,
    ...(supportsContextMenu && { supportsContextMenu }),
    theme: 'dark',
    locale: 'zh',
  });
  const nodes = () => flatten(mock.remoteTree(sessionId)?.root);
  const button = (label, within = nodes()) =>
    within.find((node) => node.tag === 'gt-button' && text(node).trim() === label);
  const control = (label) =>
    nodes().find((node) => node.tag.startsWith('gt-') && node.props?.['aria-label'] === label);
  const rows = () => nodes().filter((node) => node.tag === 'article');
  let sequence = 0;
  let coreSequence = 0;
  function send(node, name, detail) {
    assert.ok(node?.events?.[name], 'Missing component event ' + name + ' on ' + node?.tag);
    assert.ok(!node.props?.disabled, 'Control is disabled');
    mock.dispatchRemote({
      type: 'event',
      sessionId,
      sequence: ++sequence,
      name,
      detail,
      nodeId: node.id,
      bindingId: node.events[name],
    });
  }
  async function wait(predicate) {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (predicate()) return;
      await delay(12);
    }
    assert.fail(
      [String(predicate), text(mock.remoteTree(sessionId)?.root), ...frameErrors].join('\n')
    );
  }
  await wait(() => rows().length === 14);
  assert.ok(nodes().some((node) => node.props?.['data-ui-components'] === 'guyantools'));
  return {
    calls,
    copied,
    notifications,
    inAppNotifications,
    state,
    nodes,
    rows,
    control,
    button,
    wait,
    click: (label, row) =>
      send(button(label, row ? flatten(row) : undefined), 'gt-click', { disabled: false }),
    input: (label, value) => send(control(label), 'gt-input', { value }),
    change: (label, detail) => send(control(label), 'gt-change', detail),
    contextMenu: (row) => send(row, 'contextmenu', { clientX: 880, clientY: 570 }),
    clickMenuItem: () =>
      send(
        nodes().find((node) => node.tag === 'gt-menu-item'),
        'gt-click',
        { disabled: false }
      ),
    progress: (progress) =>
      coreListeners.forEach((listener) =>
        listener({ channel: 'download.progress', payload: progress, sequence: ++coreSequence })
      ),
    completed: (task) =>
      coreListeners.forEach((listener) =>
        listener({ channel: 'download.task.completed', payload: task })
      ),
    executeCommand: (id, payload) => mock.api.commands.execute(id, payload),
  };
}

test('filters and paginates queue rows, retries a task and applies progress events', async (t) => {
  const page = await fixture(t);
  page.click('下一页');
  await page.wait(() => page.rows()[0]?.props?.['aria-label'] === 'archive-14.zip');
  page.input('搜索下载任务', 'archive-0.zip');
  await page.wait(() => page.rows().length === 1);
  page.click('重试');
  await page.wait(() => page.button('暂停'));
  assert.deepEqual(page.calls.find(({ method }) => method === 'download.task.start')?.payload, {
    task_ids: ['0'],
  });
  page.progress({ ...page.state.tasks[0], received: 512, speed: 128, connections: 1 });
  await page.wait(() => text(page.rows()[0]).includes('128 B/s'));
});

test('saves native settings and adds a batch using the persisted default directory', async (t) => {
  const page = await fixture(t);
  page.click('设置');
  await page.wait(() => page.control('同时下载数'));
  page.input('同时下载数', '5');
  page.input('总下载限速', '1024');
  page.change('启用定时下载', { checked: true });
  await page.wait(() => page.control('开始时间'));
  page.change('开始时间', { value: '01:30' });
  page.click('选择目录');
  await page.wait(() => page.button('清除'));
  page.click('保存设置');
  await page.wait(() => page.button('新建下载'));
  const settings = page.calls.find(({ method }) => method === 'download.settings.update')?.payload;
  assert.equal(settings.parallel, 5);
  assert.equal(settings.limit_kib, 1024);
  assert.equal(settings.directoryGrantId, 'output');
  assert.deepEqual(settings.schedule, { enabled: true, start_minute: 90, end_minute: 420 });

  page.click('新建下载');
  await page.wait(() => page.control('下载链接'));
  const url = 'https://example.com/a\nhttps://example.com/b';
  page.input('下载链接', url);
  await page.wait(() => page.button('添加任务') && !page.button('添加任务').props.disabled);
  page.click('添加任务');
  await page.wait(() => !page.control('下载链接'));
  assert.deepEqual(page.calls.find(({ method }) => method === 'download.task.add')?.payload, {
    url,
    paused: true,
  });
  assert.match(page.notifications.at(-1)?.message ?? '', /已添加/);
});

test('notifies after a browser-created task is added', async (t) => {
  const page = await fixture(t);
  await page.executeCommand('guyantools.download-manager.browser', {
    linkUrl: 'https://example.com/browser-task.zip',
  });
  assert.match(page.notifications.at(-1)?.message ?? '', /browser-task\.zip/);
});

test('renders actual segment percentages and the file actions across the full page', async (t) => {
  const page = await fixture(t, ({ tasks }) => {
    for (const task of tasks) {
      task.total = 1600;
      task.received = 400;
      task.segments = Array.from({ length: 16 }, (_, index) => ({
        received: index < 4 ? 100 : 0,
        total: 100,
      }));
    }
    Object.assign(tasks[0], { status: 'Downloading', speed: 10, connections: 16 });
    Object.assign(tasks[1], { status: 'Done', received: 1600 });
    delete tasks[2].segments;
  });
  const bars = (row) =>
    flatten(row).filter((node) => node.props?.class === 'download-progress-segment');
  const fills = (row) =>
    bars(row).map((node) => {
      const style = node.props.style;
      if (typeof style !== 'string') return style?.['--download-segment-fill'];
      return /--download-segment-fill:([^;]+)/.exec(style)?.[1];
    });
  const header = page.nodes().find((node) => node.props?.class?.includes('download-table-head'));
  assert.deepEqual(header.children.filter((node) => node.tag === 'span').map(text), [
    '文件',
    '大小 / 进度',
    '状态',
    '速度 / 剩余时间',
    '操作',
  ]);
  const [active, completed, legacy] = page.rows();
  assert.equal(bars(active).length, 16);
  assert.ok(text(active).includes('02:00'));
  assert.ok(text(completed).includes('16/16 段完成'));
  assert.deepEqual(fills(legacy), ['25%']);
  assert.ok(!page.nodes().some((node) => node.tag === 'gt-progress-ring'));

  const updated = page.state.tasks[0].segments.map((part, index) =>
    index === 8 ? { ...part, received: 50 } : part
  );
  page.progress({ ...page.state.tasks[0], received: 450, segments: updated });
  await page.wait(() => fills(page.rows()[0])[8] === '50%');
  assert.equal(fills(page.rows()[0])[7], '0%');
  assert.equal(fills(page.rows()[0])[9], '0%');

  page.click('打开位置', page.rows()[1]);
  await page.wait(() => page.calls.some(({ method }) => method === 'download.task.reveal'));
  assert.deepEqual(page.calls.find(({ method }) => method === 'download.task.reveal')?.payload, {
    task_id: '1',
  });
  await page.wait(() => !page.button('新建下载')?.props.disabled);
  page.click('删除', page.rows()[0]);
  await page.wait(() => page.button('移除记录'));
  page.click('移除记录');
  await page.wait(() => page.rows()[0]?.props?.['aria-label'] === 'archive-1.zip');
  assert.deepEqual(page.calls.find(({ method }) => method === 'download.task.remove')?.payload, {
    task_ids: ['0'],
    delete_files: false,
  });
  assert.ok(page.inAppNotifications.at(-1)?.message.includes('已移除 1 条记录'));
});

test('confirms deleting completed files and sends completion notifications', async (t) => {
  const page = await fixture(t, ({ tasks }) => {
    tasks[1].status = 'Done';
    tasks[1].received = 1024;
  });
  page.completed({ name: 'archive-1.zip', status: 'Done' });
  await page.wait(() => page.notifications.some((item) => item.title === '下载完成'));
  page.click('删除记录', page.rows()[1]);
  await page.wait(() => page.control('同时删除已下载文件'));
  page.change('同时删除已下载文件', { checked: true });
  page.click('移除记录');
  await page.wait(() => page.calls.some(({ method }) => method === 'download.task.remove'));
  assert.deepEqual(page.calls.find(({ method }) => method === 'download.task.remove')?.payload, {
    task_ids: ['1'],
    delete_files: true,
  });
});

test('opens the shared row menu and copies the clicked download URL intact', async (t) => {
  const url = 'https://example.com/a%2Bb.zip?token=two%2Bwords&key=first%2Fsecond';
  const page = await fixture(t, ({ tasks }) => {
    tasks[1].url = url;
  });
  page.contextMenu(page.rows()[1]);
  const menu = () => page.nodes().find((node) => node.tag === 'gt-menu');
  await page.wait(menu);
  assert.equal(menu().props.x, 880);
  assert.equal(menu().props.y, 570);
  assert.match(text(menu()), /复制下载链接/);
  page.clickMenuItem();
  await page.wait(() => page.copied.length && !menu());
  assert.deepEqual(page.copied, [url]);
});

test('keeps the download list usable on hosts without row context menu support', async (t) => {
  const page = await fixture(t, undefined, false);
  assert.ok(page.rows().every((row) => !row.events?.contextmenu));
  page.click('重试', page.rows()[0]);
  await page.wait(() => page.button('暂停', flatten(page.rows()[0])));
});
