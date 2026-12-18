/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS Electron benchmark. */
// Run after the desktop build and built-in knowledge plugin resources are ready.
// This test intentionally uses only the production built-ins and the real shell.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { launch, start } = require('./benchmark-shell.cjs');
const { isSlot } = require('./pool-fixture/observe.cjs');

const desktop = path.resolve(__dirname, '../..');
const group = 'knowledge-drafts-electron';
const manifestFile = 'guyantools.plugin.json';
const plugins = [
  {
    id: 'guyantools.knowledge-text',
    pageId: 'editor',
    widgetId: 'text-summary',
    value: 'A09 text draft: persisted through disable and reopen.',
    save: async (page, value) => {
      await page.input('filename', 'a09-draft.md');
      await page.input('content', value);
      await page.click('save');
      await page.wait(
        (state) => state.status.includes('已保存') && state.value('content') === value,
        'text save'
      );
    },
    verify: (state, value) =>
      state.value('content') === value && state.value('filename') === 'a09-draft.md',
  },
  {
    id: 'guyantools.knowledge-drawio',
    pageId: 'editor',
    widgetId: 'drawio-summary',
    value: 'A09 Drawio Node',
    save: async (page, value) => {
      await page.input('name', value);
      await page.click('add-node');
      await page.wait((state) => state.text.includes(value), 'drawio node');
      await page.click('save');
      await page.wait(
        (state) => state.status === '已保存' && state.text.includes(value),
        'drawio save'
      );
    },
    verify: (state, value) => state.text.includes(value),
  },
  {
    id: 'guyantools.knowledge-excalidraw',
    pageId: 'editor',
    widgetId: 'excalidraw-summary',
    value: 'A09 Excalidraw Shape',
    save: async (page, value) => {
      await page.click('add-rectangle');
      await page.input('label', value);
      await page.click('save');
      await page.wait(
        (state) => state.status === '已保存' && state.text.includes(value),
        'excalidraw save'
      );
    },
    verify: (state, value) => state.text.includes(value),
  },
];

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function flatten(node) {
  return [node, ...(node.children ?? []).flatMap(flatten)];
}

function pageState(tree) {
  const nodes = tree ? flatten(tree.root) : [];
  const actions = new Map();
  for (const node of nodes) {
    const key = node.props?.['data-action-key'];
    if (key) actions.set(key, node);
  }
  const statusNode = nodes.find((node) => node.props?.role === 'status');
  const status = statusNode
    ? flatten(statusNode)
        .map((node) => node.text ?? '')
        .join('')
    : '';
  return {
    actions,
    status,
    text: nodes.map((node) => node.text ?? '').join(''),
    value: (key) => actions.get(key)?.props?.value,
  };
}

async function createPageHarness({ run, invoke, until, applyRemoteFrame }, pluginId, pageId) {
  const sessionId = await run(
    async ({ pluginId, pageId }) => {
      const frames = [];
      const off = window.pluginHostApi.onRemoteWidgetFrame((frame) => frames.push(frame));
      window.__knowledgeDrafts = { frames, off };
      return window.pluginHostApi.mountRemotePage({
        pluginId,
        pageId,
        width: 960,
        height: 620,
      });
    },
    { pluginId, pageId }
  );
  let tree;
  let sequence = 0;

  async function read() {
    const frames = await run(() => window.__knowledgeDrafts.frames.splice(0));
    for (const frame of frames) {
      if (frame.sessionId !== sessionId) continue;
      if (frame.type === 'connection') continue;
      assert.notEqual(frame.type, 'error', `${pluginId}: ${frame.message}`);
      tree = applyRemoteFrame(tree, frame);
      await invoke('sendRemoteWidget', {
        type: 'ack',
        sessionId,
        revision: tree.revision,
      });
    }
    return pageState(tree);
  }

  async function wait(predicate, label) {
    return until(async () => {
      const state = await read();
      return predicate(state) ? state : false;
    }, `${pluginId}: ${label}`);
  }

  async function send(key, name, value) {
    const state = await wait((current) => current.actions.has(key), `action ${key}`);
    const node = state.actions.get(key);
    const bindingId = node.events?.[name];
    assert(bindingId, `${pluginId}: missing ${name} binding for ${key}`);
    await invoke('sendRemoteWidget', {
      type: 'event',
      sessionId,
      sequence: ++sequence,
      nodeId: node.id,
      name,
      bindingId,
      ...(value === undefined ? {} : { value }),
    });
  }

  return {
    sessionId,
    read,
    wait,
    click: (key) => send(key, 'click'),
    input: (key, value) => send(key, 'input', value),
    change: (key, value) => send(key, 'change', value),
    dispose: async () => {
      await invoke('sendRemoteWidget', { type: 'dispose', sessionId });
      await run(() => {
        window.__knowledgeDrafts?.off();
        delete window.__knowledgeDrafts;
      });
    },
  };
}

async function check(electron) {
  const { app, webContents } = electron;
  const profile = process.env.GT_BENCH_ROOT;
  assert(!app.isPackaged && process.env.GT_BENCH_GROUP === group);
  const shell = await start(electron, profile);
  const { win, run, invoke, until, delay } = shell;
  const { applyRemoteFrame } = await import('@guyantools/plugin-sdk');
  const created = [];
  app.on('web-contents-created', (_, contents) => created.push(contents));

  const manifests = plugins.map((plugin) => ({
    ...plugin,
    manifest: readJson(
      path.join(
        desktop,
        'resources',
        'knowledge-plugins',
        plugin.id.replace('guyantools.', ''),
        manifestFile
      )
    ),
  }));
  const records = await invoke('listPlugins');
  for (const plugin of manifests) {
    const record = records.find((item) => item.manifest.id === plugin.id);
    assert(record, `${plugin.id}: builtin record missing`);
    assert.equal(record.installSource.type, 'builtin');
    if (!record.enabled) assert.equal((await invoke('enablePlugin', plugin.id)).status, 'enabled');
  }

  const pages = new Map();
  try {
    for (const plugin of manifests) {
      const page = await createPageHarness(
        { run, invoke, until, applyRemoteFrame },
        plugin.id,
        plugin.pageId
      );
      pages.set(plugin.id, page);
      await page.wait((state) => state.actions.has('save'), 'initial page');
      await plugin.save(page, plugin.value);
      const saved = await page.wait((state) => plugin.verify(state, plugin.value), 'saved page');
      assert(plugin.verify(saved, plugin.value));
    }

    for (const page of pages.values()) await page.dispose();
    pages.clear();

    const cardInstances = await run(async (items) => {
      const layout = await window.homeLayoutApi.getHomeLayout();
      const category = layout.categories[0];
      if (!category) throw Error('Home category missing');
      const result = [];
      let row = 1;
      for (const item of items) {
        const widget = item.manifest.contributes.widgets.find(
          (entry) => entry.id === item.widgetId
        );
        const size = widget.size ?? widget.responsiveSizes?.standard ?? { colSpan: 4, rowSpan: 2 };
        const id = 'knowledge-draft-' + item.id;
        result.push(
          await window.homeLayoutApi.createWidget({
            id,
            categoryId: category.id,
            label: widget.title,
            sourceType: 'plugin',
            widgetType: 'plugin',
            widgetConfig: { pluginId: item.id, widgetId: item.widgetId, layout: widget.layout },
            col: 1,
            row,
            ...size,
            preferredCol: 1,
            preferredRow: row,
            priority: row,
            color: '#357870',
            hidden: false,
          })
        );
        row += size.rowSpan;
      }
      return result;
    }, manifests);
    assert.equal(cardInstances.length, manifests.length);

    async function reloadHome() {
      const loaded = once(win.webContents, 'did-finish-load');
      win.webContents.reload();
      await loaded;
      await until(
        () => run(() => !!document.querySelector('.comp-area') && !document.hidden),
        'home reload'
      );
    }

    async function cardContains(values) {
      return until(async () => {
        const result = await run((needles) => {
          const hosts = [...document.querySelectorAll('.remote-plugin-widget')];
          return needles.map((needle) =>
            hosts.some((host) => host.shadowRoot?.textContent?.includes(needle))
          );
        }, values);
        if (result.every(Boolean)) return result;
        await run(() => {
          const viewport = document
            .querySelector('.comp-area-viewport')
            ?.shadowRoot?.querySelector('[part=viewport]');
          if (viewport) viewport.scrollTop += Math.max(1, viewport.clientHeight / 2);
        });
        return false;
      }, 'knowledge card values');
    }

    await reloadHome();
    await cardContains(manifests.map((plugin) => plugin.value));

    for (const plugin of manifests) {
      assert.equal((await invoke('disablePlugin', plugin.id)).status, 'disabled');
    }
    await delay(200);
    for (const plugin of manifests) {
      assert.equal((await invoke('enablePlugin', plugin.id)).status, 'enabled');
    }

    for (const plugin of manifests) {
      const page = await createPageHarness(
        { run, invoke, until, applyRemoteFrame },
        plugin.id,
        plugin.pageId
      );
      pages.set(plugin.id, page);
      const state = await page.wait(
        (current) => plugin.verify(current, plugin.value),
        'reopened saved page'
      );
      assert(plugin.verify(state, plugin.value));
    }
    for (const page of pages.values()) await page.dispose();
    pages.clear();

    await reloadHome();
    await cardContains(manifests.map((plugin) => plugin.value));

    const pluginPaths = manifests
      .map((plugin) =>
        path.join(desktop, 'resources', 'knowledge-plugins', plugin.id.replace('guyantools.', ''))
      )
      .map((value) => value.replaceAll('\\', '/'));
    assert(created.length > 0, 'Expected pooled runtime WebContents to be created');
    assert(
      created.every((contents) => !contents.isDestroyed() && isSlot(contents.getURL())),
      'A knowledge plugin opened a dedicated WebContents'
    );
    assert(
      webContents
        .getAllWebContents()
        .filter(
          (contents) =>
            !contents.isDestroyed() && pluginPaths.some((root) => contents.getURL().includes(root))
        ).length === 0
    );

    for (const item of cardInstances)
      await run((id) => window.homeLayoutApi.deleteWidget(id), item.id ?? item);
    await reloadHome();
    fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
    console.log(
      'KNOWLEDGE_DRAFTS_PASS',
      JSON.stringify({
        plugins: manifests.map(({ id }) => id),
        cards: cardInstances.length,
        dedicatedViews: 0,
      })
    );
  } finally {
    for (const page of pages.values()) await page.dispose().catch(() => {});
    if (!win.isDestroyed()) win.close();
  }
}

if (!process.versions.electron) {
  launch(__filename, group);
} else {
  check(require('electron'))
    .then(() => require('electron').app.quit())
    .catch((error) => {
      console.error('KNOWLEDGE_DRAFTS_FAILED', error);
      require('electron').app.exit(1);
    });
}
