import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { buildPlugin, validatePlugin } from '@guyantools/plugin-cli';
import { createPluginMock } from '@guyantools/plugin-sdk';

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>GitHub Blog</title>
    <link>https://github.blog/</link>
    <description>工程与开源动态</description>
    <item>
      <title><![CDATA[Rust &amp; TypeScript 插件架构演进]]></title>
      <link>https://github.blog/2026/05/plugin-architecture/</link>
      <guid>gh-post-1</guid>
      <dc:creator>Octocat</dc:creator>
      <pubDate>Tue, 22 Dec 2026 01:00:00 GMT</pubDate>
      <category>Engineering</category>
      <description><![CDATA[<p>探索安全沙箱与远程 UI 的协同方式。</p>]]></description>
      <content:encoded><![CDATA[<p>第一段：探索安全沙箱与远程 UI 的协同方式。</p><p>第二段：完全离线可控的增量补丁机制。</p>]]></content:encoded>
    </item>
  </channel>
</rss>`;

const SAMPLE_ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>阮一峰的网络日志</title>
  <subtitle>科技爱好者周刊</subtitle>
  <link href="https://www.ruanyifeng.com/blog/" rel="alternate" />
  <entry>
    <id>tag:ruanyifeng.com,2026:weekly-401</id>
    <title>科技爱好者周刊（第 401 期）：信息聚合的回归</title>
    <link href="/blog/2026/12/weekly-401.html" rel="alternate" />
    <published>2026-12-21T08:00:00Z</published>
    <author><name>阮一峰</name></author>
    <summary type="html">&lt;p&gt;本期讨论 RSS 与主动抓取工具如何重新夺回信息主权。&lt;/p&gt;</summary>
  </entry>
</feed>`;

const SAMPLE_JSON_FEED = JSON.stringify({
  version: 'https://jsonfeed.org/version/1.1',
  title: 'JSON Feed 专栏',
  home_page_url: 'https://feed.example.net/',
  items: [
    {
      id: 'jf-1',
      title: 'JSON Feed 1.1 标准在聚合器中的实践',
      url: 'https://feed.example.net/posts/jf-1',
      content_text: [
        '## Markdown 正文',
        '',
        '**粗体**和 *斜体*，以及 [相关文章](./other) 和 [空链接]()。',
        '',
        '- 第一条',
        '',
        '> 引用段落',
        '',
        '    const example = "<example>";',
        '',
        '| 格式 | 内容 |',
        '| --- | --- |',
        '| JSON | Feed |',
        '',
        '<div>正文中的 HTML 标签</div>',
      ].join('\n'),
      date_published: '2026-12-22T01:30:00Z',
      authors: [{ name: '云舒' }],
      tags: ['Feed', 'JSON'],
      image: 'https://feed.example.net/images/jf-1.png',
      attachments: [
        {
          url: 'https://feed.example.net/audio/jf-1.mp3',
          mime_type: 'audio/mpeg',
          title: '音频版本',
        },
      ],
    },
  ],
});

const SAMPLE_HN_HTML = `<!doctype html>
<html>
  <head>
    <title>Hacker News</title>
    <link rel="alternate" type="application/rss+xml" title="HN Official RSS" href="/rss" />
  </head>
  <body>
    <table>
      <tr class="athing" id="42001">
        <td class="title"><span class="titleline"><a href="https://example.org/local-first">Local-First Feed Readers in 2026</a><span class="sitebit"> (<span class="sitestr">example.org</span>)</span></span></td>
      </tr>
      <tr class="athing" id="42002">
        <td class="title"><span class="titleline"><a href="item?id=42002">Show HN: Pooled Worker Web Plugins</a></span></td>
      </tr>
    </table>
  </body>
</html>`;

const SAMPLE_V2EX_JSON = JSON.stringify([
  {
    id: 109001,
    title: '大家现在都用什么方式聚合技术资讯？',
    url: 'https://www.v2ex.com/t/109001',
    content: '除了传统 RSS 之外，一些没有提供 Feed 的网站也很想一起看。',
    created: 1797890000,
    member: { username: 'dev_reader' },
  },
]);

const SAMPLE_CUSTOM_WEB = `<!doctype html>
<html>
  <head><title>前端雷达</title></head>
  <body>
    <main>
      <article class="news-card">
        <h2><a href="/posts/vue-remote-ui">深入理解 Vue 自定义渲染器与 Remote UI</a></h2>
        <p class="lead">介绍如何把 Vue 组件运行在无 DOM 的 Worker 沙箱内。</p>
        <time datetime="2026-12-22T00:30:00Z">2026-12-22</time>
        <span class="by">林墨</span>
      </article>
      <article class="news-card">
        <h2><a href="/posts/rss-atom-guide">构建零依赖 RSS/Atom 与 HTML 选择器解析器</a></h2>
        <p class="lead">无需浏览器 DOMParser 即可稳定解析信息源。</p>
        <time datetime="2026-12-21T16:00:00Z">2026-12-21</time>
        <span class="by">苏白</span>
      </article>
      <article class="news-card">
        <h2><a href="/posts/hiring-ad">广告：诚聘高级推广经理</a></h2>
        <p class="lead">推广内容示例，应被排除规则过滤。</p>
      </article>
    </main>
  </body>
</html>`;

const SAMPLE_AUTO_WEB = `<!doctype html>
<html>
  <head><title>独立博客聚合页</title></head>
  <body>
    <nav><a href="/">首页</a><a href="/login">登录</a></nav>
    <main>
      <article>
        <h2><a href="/a/1">无需选择器也能自动识别网页文章列表</a></h2>
        <p>智能提取模式会优先解析语义化 article 区块。</p>
      </article>
      <article>
        <h2><a href="/a/2">离线优先桌面端工具的架构思考</a></h2>
        <p>把网络、存储与渲染严格隔离在宿主能力边界之内。</p>
      </article>
      <article>
        <h2><a href="/a/3">多信息源阅读器的信息密度与分页策略</a></h2>
        <p>控制单屏节点数可以保持极速响应。</p>
      </article>
    </main>
  </body>
</html>`;

const SAMPLE_OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <body>
    <outline text="精选订阅">
      <outline type="rss" text="JSON Feed 专栏" xmlUrl="https://feed.example.net/feed.json" htmlUrl="https://feed.example.net/" />
    </outline>
  </body>
</opml>`;

const SAMPLE_SOURCES = [
  {
    id: 'src-atom',
    name: '阮一峰的网络日志',
    kind: 'rss',
    url: 'https://www.ruanyifeng.com/blog/atom.xml',
  },
  { id: 'src-rss', name: 'GitHub Blog', kind: 'rss', url: 'https://github.blog/feed/' },
  {
    id: 'src-hacker-news',
    name: 'Hacker News 首页',
    kind: 'web-html',
    url: 'https://news.ycombinator.com/',
    description: '来源顶部应隐藏此备注',
    htmlConfig: {
      mode: 'selector',
      listSelector: 'tr.athing',
      titleSelector: '.titleline > a',
      linkSelector: '.titleline > a',
      summarySelector: '.sitestr',
    },
  },
  {
    id: 'src-json',
    name: 'V2EX 热门话题',
    kind: 'web-json',
    url: 'https://www.v2ex.com/api/topics/hot.json',
    jsonConfig: {
      titlePath: 'title',
      linkPath: 'url',
      summaryPath: 'content',
      timePath: 'created',
      authorPath: 'member.username',
    },
  },
];

function flatten(node) {
  return node ? [node, ...(node.children ?? []).flatMap(flatten)] : [];
}

function createHarness(mock, sessionId, errors) {
  let seq = 0;
  const nodes = () => flatten(mock.remoteTree(sessionId)?.root);
  const allText = () =>
    nodes()
      .map((n) => n.text ?? '')
      .join('\n');

  async function waitForText(expected, timeoutMs = 3000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (allText().includes(expected)) return;
      await delay(15);
    }
    assert.fail(
      `Timeout waiting for Remote UI text "${expected}". Errors: ${JSON.stringify(errors)}. Snapshot text:\n${allText().slice(0, 800)}`
    );
  }

  async function waitForKey(actionKey, expanded) {
    const start = Date.now();
    while (Date.now() - start < 3000) {
      const target = nodes().find(
        (n) =>
          n.props?.['data-action-key'] === actionKey &&
          (expanded === undefined || String(n.props['aria-expanded']) === String(expanded))
      );
      if (target) return target;
      await delay(15);
    }
    const current = nodes().find((node) => node.props?.['data-action-key'] === actionKey);
    assert.fail(
      `Timeout waiting for control "${actionKey}" (expanded: ${expanded}). Current: ${JSON.stringify(current?.props)}. Errors: ${JSON.stringify(errors)}`
    );
  }

  async function click(actionKey) {
    const target = await waitForKey(actionKey);
    clickNode(target);
  }

  function clickNode(target) {
    assert.ok(target.events?.click, `Node ${target.id} has no click binding`);
    mock.dispatchRemote({
      type: 'event',
      sessionId,
      name: 'click',
      sequence: ++seq,
      nodeId: target.id,
      bindingId: target.events.click,
    });
  }

  async function typeValue(actionKey, value, eventName = 'input') {
    const target = await waitForKey(actionKey);
    const bindingId = target.events?.[eventName] ?? target.events?.change ?? target.events?.input;
    assert.ok(bindingId, `Control "${actionKey}" has no ${eventName}/change binding`);
    const actualName = target.events?.[eventName]
      ? eventName
      : target.events?.change
        ? 'change'
        : 'input';
    mock.dispatchRemote({
      type: 'event',
      sessionId,
      name: actualName,
      sequence: ++seq,
      nodeId: target.id,
      bindingId,
      value,
      ...(eventName === 'gt-change' ? { detail: { value } } : {}),
    });
  }

  return { nodes, allText, waitForText, waitForKey, click, clickNode, typeValue };
}

function assertNoUndefined(value) {
  JSON.stringify(value, (_key, item) => {
    assert.notEqual(item, undefined, 'plugin storage payload must omit undefined values');
    return item;
  });
}

test('pooled feed aggregator builds cleanly and switches home, source, and settings views inside one page', async (t) => {
  const root = await mkdtemp(join(process.cwd(), '.feed-agg-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  for (const name of [
    'guyantools.plugin.json',
    'guyantools.plugin.schema.json',
    'src',
    'tsconfig.json',
    'widgets',
  ]) {
    await cp(name, join(root, name), { recursive: true });
  }

  const { outDir } = await buildPlugin(root);
  const manifest = await validatePlugin(root);

  assert.equal(manifest.workerRuntime, 'pooled');
  assert.ok(manifest.permissions.includes('network.unrestricted'));
  const scheduledCommand = 'guyantools.feed-aggregator.refresh-scheduled';
  assert.equal(
    manifest.contributes.backgroundTasks.find((task) => task.id === scheduledCommand)?.schedule,
    'every:1m'
  );
  assert.deepEqual(manifest.entry, { worker: 'dist/worker.js' });
  assert.deepEqual(
    manifest.contributes.pages.map((p) => p.id),
    ['main']
  );
  assert.equal(
    manifest.contributes.widgets.find((widget) => widget.id === 'digest')?.render,
    'remote'
  );
  assert.deepEqual(
    (await readdir(outDir)).filter((name) => name.endsWith('.js') || name.endsWith('.html')),
    ['worker.js']
  );

  const workerCode = await readFile(join(outDir, 'worker.js'), 'base64');
  const { activate } = await import('data:text/javascript;base64,' + workerCode);

  const mock = createPluginMock({
    pluginId: manifest.id,
    permissions: manifest.permissions,
    theme: 'light',
  });
  const { api } = mock;
  const openedPages = [];
  api.navigation.openPage = async (pageId, pageTarget) => openedPages.push({ pageId, pageTarget });
  const storageSet = api.storage.set.bind(api.storage);
  api.storage.set = async (key, value) => {
    assertNoUndefined(value);
    return storageSet(key, value);
  };
  const remoteErrors = [];
  const origSend = api.remoteUI.send.bind(api.remoteUI);
  api.remoteUI.send = async (frame) => {
    if (frame.type === 'error') remoteErrors.push(frame);
    try {
      return await origSend(frame);
    } catch (error) {
      remoteErrors.push({
        sessionId: frame.sessionId,
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  };

  const routes = new Map([
    ['https://www.ruanyifeng.com/blog/atom.xml', { status: 200, body: SAMPLE_ATOM }],
    ['https://github.blog/feed/', { status: 200, body: SAMPLE_RSS }],
    ['https://news.ycombinator.com/', { status: 200, body: SAMPLE_HN_HTML }],
    ['https://news.ycombinator.com/rss', { status: 200, body: SAMPLE_RSS }],
    ['https://www.v2ex.com/api/topics/hot.json', { status: 200, body: SAMPLE_V2EX_JSON }],
    ['https://radar.example.dev/news', { status: 200, body: SAMPLE_CUSTOM_WEB }],
    ['https://auto.example.dev/blog', { status: 200, body: SAMPLE_AUTO_WEB }],
    ['https://feed.example.net/feed.json', { status: 200, body: SAMPLE_JSON_FEED }],
  ]);

  const fetchedUrls = [];
  const requestInputs = [];
  api.network.fetch = async (input) => {
    fetchedUrls.push(input.url);
    requestInputs.push(input);
    const hit = routes.get(input.url);
    if (!hit) {
      return { status: 404, headers: {}, body: 'Not Found', finalUrl: input.url };
    }
    if (
      input.url === 'https://feed.example.net/feed.json' &&
      input.headers?.['If-None-Match'] === '"json-feed-v1"'
    ) {
      return {
        status: 304,
        headers: { etag: '"json-feed-v1"' },
        body: '',
        finalUrl: input.url,
      };
    }
    return {
      status: hit.status,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        ...(input.url === 'https://feed.example.net/feed.json' ? { etag: '"json-feed-v1"' } : {}),
      },
      body: hit.body,
      finalUrl: input.url,
    };
  };

  const openedUrls = [];
  api.system.openExternal = async (url) => {
    openedUrls.push(url);
  };
  const notifications = [];
  api.system.showNotification = async (payload) => {
    notifications.push(payload);
  };
  const logs = [];
  api.logger.info = async (message, meta) => logs.push({ level: 'info', message, ...meta });
  api.logger.error = async (message, meta) => logs.push({ level: 'error', message, ...meta });

  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    mock.dispose();
  });

  await activate(
    api,
    { ...(await api.getContext()), runtime: manifest.runtime },
    controller.signal
  );

  assert.equal(mock.calls.filter((c) => c.operation === 'worker.ready').length, 1);

  const digestSession = 'session-digest';
  mock.dispatchRemote({
    type: 'mount',
    version: 1,
    sessionId: digestSession,
    widgetId: 'digest',
    instanceId: 'digest-card',
    pluginId: manifest.id,
    width: 144,
    height: 110,
    colSpan: 2,
    rowSpan: 2,
    visible: true,
    interactive: true,
    theme: 'light',
    locale: 'zh-CN',
  });
  const digestCard = createHarness(mock, digestSession, remoteErrors);
  await digestCard.waitForText('请先在插件设置中启用信息源');
  assert.ok(digestCard.nodes().some((node) => node.tag === 'gt-scrollbar'));

  // 挂载唯一宿主页面（主页聚合 + 独立信息源页面 + 设置页面）
  const mainSession = 'session-main';
  mock.dispatchRemote({
    type: 'mount',
    version: 1,
    sessionId: mainSession,
    widgetId: 'page:main',
    instanceId: 'main',
    pluginId: manifest.id,
    width: 1280,
    height: 820,
    colSpan: 12,
    rowSpan: 12,
    visible: true,
    interactive: true,
    theme: 'light',
    locale: 'zh-CN',
  });

  const main = createHarness(mock, mainSession, remoteErrors);
  await main.waitForText('聚合信息流');
  await main.waitForText('还没有聚合条目');
  assert.equal((await api.storage.get('feed.sources.v1'))?.length ?? 0, 0);
  await api.commands.execute(scheduledCommand);
  assert.deepEqual(fetchedUrls, []);
  assert.deepEqual(notifications, []);

  await main.click('nav-settings');
  await main.waitForText('暂无信息源');
  await main.typeValue('settings-tabs', 'data', 'change');
  await main.typeValue('data-transfer-text', JSON.stringify({ sources: SAMPLE_SOURCES }));
  await main.click('data-import-json');
  await main.waitForText('JSON 导入成功：新增 4 个信息源');
  await main.typeValue('settings-tabs', 'rules', 'change');
  await main.waitForKey('rule-name');
  await main.typeValue('rule-name', 'Never Match Rule');
  await main.typeValue('rule-include', 'never-match-keyword');
  await main.click('rule-save');
  await main.waitForText('Never Match Rule');
  assert.equal(((await api.storage.get('feed.rules.v1')) ?? []).length, 1);
  await main.typeValue('settings-tabs', 'sources', 'change');
  await main.click('edit-source-src-hacker-news');
  await main.typeValue('form-request-headers', '{"Accept-Language":"zh-CN"}');
  await main.click('form-save');
  const configuredSource = (await api.storage.get('feed.sources.v1')).find(
    (source) => source.id === 'src-hacker-news'
  );
  assert.equal(configuredSource.request.headers['Accept-Language'], 'zh-CN');
  await main.click('nav-home');
  await main.waitForText('阮一峰的网络日志');
  await main.waitForText('Hacker News 首页');
  await main.waitForText('V2EX 热门话题');
  assert.equal((await main.waitForKey('home-refresh-all')).tag, 'gt-button');
  assert.equal((await main.waitForKey('home-search')).tag, 'gt-input');
  assert.equal((await main.waitForKey('home-sort')).tag, 'gt-select');
  assert.equal((await main.waitForKey('home-filter')).tag, 'gt-tabs');
  assert.ok(main.nodes().some((node) => node.tag === 'gt-scrollbar'));

  // 1) 从聚合页刷新四种信息源，已打开的卡片同步更新。
  await main.click('home-refresh-all');
  await main.waitForText('Rust & TypeScript 插件架构演进');
  await main.waitForText('科技爱好者周刊（第 401 期）');
  await main.waitForText('Local-First Feed Readers in 2026');
  await main.waitForText('大家现在都用什么方式聚合技术资讯？');
  await digestCard.waitForText('科技爱好者周刊（第 401 期）');
  assert.ok(digestCard.nodes().some((node) => node.tag === 'time'));
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].tone, 'success');
  assert.match(notifications[0].message, /4 个信息源正常/);
  assert.doesNotMatch(main.allText(), /全部同步完成/);
  const batchLogs = logs.filter((entry) => entry.trigger === 'batch');
  assert.equal(batchLogs.length, 4);
  for (const entry of batchLogs) {
    assert.equal(entry.level, 'info');
    assert.equal(entry.ok, true);
    assert.equal(entry.statusCode, 200);
    assert.ok(entry.durationMs >= 0);
    assert.ok(entry.fetchedCount > 0 && entry.addedCount > 0);
  }

  // 验证优化后节点数非常精简（远低于 1024 上限）
  const homeNodeCount = main.nodes().length;
  assert.ok(
    homeNodeCount < 350,
    `Expected < 350 nodes after SVG path optimization, got ${homeNodeCount}`
  );

  // 测试主页搜索过滤、收藏与外链打开
  await main.click('detail-toggle-star');
  await main.waitForText('已收藏');
  await main.click('detail-open-external');
  await delay(30);
  assert.equal(openedUrls.length, 1);
  assert.ok(openedUrls[0].startsWith('https://'));

  await main.typeValue('home-search', 'V2EX');
  await delay(60);
  assert.equal(main.allText().includes('大家现在都用什么方式聚合技术资讯？'), true);
  assert.equal(main.allText().includes('Local-First Feed Readers in 2026'), false);
  await main.typeValue('home-search', '');
  await delay(60);
  await main.typeValue('home-save-view-name', 'V2EX 视图');
  await main.click('home-save-view');
  await main.waitForKey('home-saved-view');
  assert.equal(((await api.storage.get('feed.views.v1')) ?? []).at(-1).name, 'V2EX 视图');

  // 检查首页卡片命令输出
  const digest = await api.commands.execute('guyantools.feed-aggregator.summary');
  assert.equal(digest.accepted, true);
  assert.ok(digest.result.rows.length >= 4);

  const tabs = await digestCard.waitForKey('digest-source-tabs');
  assert.equal(tabs.props.variant, 'scrollable');
  assert.deepEqual(
    tabs.props.items.map((item) => item.value),
    SAMPLE_SOURCES.map((item) => item.id)
  );
  await digestCard.typeValue('digest-source-tabs', 'src-hacker-news', 'gt-change');
  await digestCard.waitForText('Show HN: Pooled Worker Web Plugins');
  assert.equal(digestCard.allText().includes('科技爱好者周刊（第 401 期）'), false);

  const extraRows = Array.from(
    { length: 10 },
    (_, index) =>
      `<tr class="athing"><td><span class="titleline"><a href="https://example.org/extra-${index}">额外更新 ${index + 1}</a></span></td></tr>`
  ).join('');
  routes.get('https://news.ycombinator.com/').body = SAMPLE_HN_HTML.replace(
    '</table>',
    extraRows + '</table>'
  );
  const refreshStart = fetchedUrls.length;
  const sync = await digestCard.waitForKey('digest-refresh');
  assert.equal(sync.tag, 'gt-icon-button');
  assert.equal(sync.props['data-widget-header-action'], 'true');
  await digestCard.click('digest-refresh');
  await digestCard.waitForText('同步完成 · 新增 10 条');
  assert.deepEqual(fetchedUrls.slice(refreshStart), ['https://news.ycombinator.com/']);
  const articleNodes = (card) =>
    card.nodes().filter((node) => node.props?.['data-action-key']?.startsWith('digest-article-'));
  assert.equal(articleNodes(digestCard).length, 6);
  mock.dispatchRemote({
    type: 'resize',
    sessionId: digestSession,
    width: 900,
    height: 500,
    colSpan: 12,
    rowSpan: 7,
  });
  await digestCard.waitForText('额外更新 10');
  assert.equal(articleNodes(digestCard).length, 12);
  assert.ok(digestCard.nodes().some((node) => node.props?.['data-columns'] === 3));

  const mount = (sessionId, widgetId, extra = {}) => {
    mock.dispatchRemote({
      type: 'mount',
      version: 1,
      sessionId,
      widgetId,
      instanceId: sessionId,
      pluginId: manifest.id,
      width: 900,
      height: 500,
      colSpan: 12,
      rowSpan: 7,
      visible: true,
      interactive: true,
      theme: 'light',
      locale: 'zh-CN',
      ...extra,
    });
    return createHarness(mock, sessionId, remoteErrors);
  };
  function findArticle(card, title) {
    return articleNodes(card).find((node) => node.props.title === title);
  }

  const fixed = mount('fixed-card', 'source-digest');
  await fixed.waitForText('在上方选择一个信息源');
  await fixed.typeValue('digest-source-select', 'src-rss', 'gt-change');
  await fixed.waitForText('Rust & TypeScript 插件架构演进');
  assert.ok(!findArticle(fixed, 'Show HN: Pooled Worker Web Plugins'));
  assert.equal(
    await api.settings.get('widgetSourceId', { kind: 'widget', instanceId: 'fixed-card' }),
    'src-rss'
  );
  // The home context menu pauses input to all cards while leaving their content visible.
  const anotherFixed = mount('another-fixed-card', 'source-digest', { interactive: false });
  await anotherFixed.waitForText('在上方选择一个信息源');
  assert.equal(articleNodes(anotherFixed).length, 0);
  assert.ok(!(await anotherFixed.waitForKey('digest-source-select')).props.disabled);
  const pausedDigest = mount('paused-digest', 'digest', { interactive: false });
  assert.ok(!(await pausedDigest.waitForKey('digest-refresh')).props.disabled);

  for (const [card, title] of [
    [digestCard, 'Show HN: Pooled Worker Web Plugins'],
    [fixed, 'Rust & TypeScript 插件架构演进'],
  ]) {
    card.clickNode(findArticle(card, title));
    await delay(30);
    const opened = openedPages.at(-1);
    assert.equal(opened.pageId, 'main');
    assert.ok(opened.pageTarget);
    const page = mount('article-' + opened.pageTarget, 'page:main', {
      pageTarget: opened.pageTarget,
    });
    await page.waitForText(title);
    const reader = page.nodes().find((node) => node.props?.class === 'fa-reader__title');
    assert.match(
      flatten(reader)
        .map((node) => node.text ?? '')
        .join(''),
      new RegExp(title)
    );
  }

  // 2) 点击左侧某个信息源，进入「一个信息源一个页面」的专属页面（Hacker News 首页）
  await main.click('nav-source-src-hacker-news');
  await main.waitForText('网页抓取（CSS 选择器）');
  await main.waitForText('Local-First Feed Readers in 2026');
  await main.waitForText('Show HN: Pooled Worker Web Plugins');
  await main.waitForText('HN Official RSS');
  const sourceHeader = main.nodes().find((node) => node.props?.class === 'fa-page-head');
  assert.doesNotMatch(
    flatten(sourceHeader)
      .map((node) => node.text ?? '')
      .join('\n'),
    /https?:\/\/|来源顶部应隐藏此备注/
  );
  assert.ok(
    !flatten(sourceHeader).some((node) => node.props?.['data-action-key'] === 'source-open-site')
  );
  // 本源页面不应混入其他源的文章
  assert.equal(main.allText().includes('大家现在都用什么方式聚合技术资讯？'), false);

  // 测试一键将网页自动发现的 RSS 源添加为独立 RSS 源页面
  await main.click('discover-https://news.ycombinator.com/rss');
  await main.waitForText('已添加信息源「HN Official RSS」');

  // 3) 切换到设置页面，新增自定义网页抓取源（含正则排除规则）并测试抓取预览
  await main.click('nav-settings');
  await main.waitForText('信息源与抓取设置');

  await main.typeValue('form-kind', 'web-html', 'change');
  await delay(40);
  await main.typeValue('form-name', '前端雷达');
  await main.typeValue('form-url', 'https://radar.example.dev/news');
  await main.typeValue('form-html-list', 'article.news-card');
  await main.typeValue('form-html-title', 'h2 a');
  await main.typeValue('form-html-link', 'h2 a');
  await main.typeValue('form-html-summary', 'p.lead');
  await main.typeValue('form-html-author', 'span.by');
  await main.typeValue('form-html-exclude', '广告');

  await main.click('form-test-scrape');
  await main.waitForText('测试抓取成功');
  await main.waitForText('解析到 2 条内容');
  assert.ok(logs.some((entry) => entry.trigger === 'test' && entry.fetchedCount === 2));
  await main.waitForText('深入理解 Vue 自定义渲染器与 Remote UI');
  assert.equal(main.allText().includes('诚聘高级推广经理'), false);

  await main.click('form-save-and-fetch');
  await main.waitForText('已新增信息源「前端雷达」');

  // 左侧导航栏自动出现新信息源的独立页面入口，点击进入验证
  const customNav = main
    .nodes()
    .find(
      (n) =>
        n.props?.['data-action-key']?.startsWith('nav-source-src-') &&
        flatten(n).some((c) => c.text?.includes('前端雷达'))
    );
  assert.ok(customNav, 'Sidebar should list newly added source as its own page');
  await main.click(customNav.props['data-action-key']);
  await main.waitForText('林墨');
  await main.waitForText('构建零依赖 RSS/Atom 与 HTML 选择器解析器');

  // 4) 切回设置页测试「智能自动提取」预设模板（无选择器抓取）
  await main.click('nav-settings');
  await main.click('preset-generic-web-auto');
  await main.waitForText('已载入模板「任意网页智能抓取模板」');
  await main.typeValue('form-name', '独立博客精选');
  await main.typeValue('form-url', 'https://auto.example.dev/blog');
  await main.click('form-test-scrape');
  await main.waitForText('无需选择器也能自动识别网页文章列表');
  await main.click('form-save-and-fetch');
  await main.waitForText('已新增信息源「独立博客精选」');

  // 5) 在同一宿主页面内验证设置分栏与 OPML 导入导出
  await main.typeValue('settings-tabs', 'preferences', 'change');
  await main.typeValue('pref-page-size', '10');
  await main.click('pref-save');
  await main.waitForText('偏好设置已保存并与宿主设置同步');
  assert.equal(await api.settings.get('pageSize'), 10);

  await main.typeValue('settings-tabs', 'data', 'change');
  await main.click('data-export-json');
  await main.waitForText('完整 JSON 备份已复制到剪贴板');
  await main.waitForText('备份预览');
  await main.click('data-export-opml');
  await main.waitForText('已生成 OPML 2.0 订阅清单');
  await main.typeValue('data-transfer-text', SAMPLE_OPML);
  await main.click('data-import-opml');
  await main.waitForText('OPML 导入成功：新增 1 个 RSS 订阅源');

  // 刷新导入的 JSON Feed 源
  const storedSources = await api.storage.get('feed.sources.v1');
  const jsonFeedSource = storedSources.find((s) => s.url === 'https://feed.example.net/feed.json');
  assert.ok(jsonFeedSource, 'Imported OPML source should be persisted in storage');
  const notificationCount = notifications.length;
  api.system.showNotification = async (payload) => {
    notifications.push(payload);
    throw new Error('宿主通知暂不可用');
  };
  const jsonFeedRes = await api.commands.execute('guyantools.feed-aggregator.refresh-source', {
    sourceId: jsonFeedSource.id,
  });
  assert.equal(jsonFeedRes.result.ok, true);
  assert.equal(jsonFeedRes.result.fetchedCount, 1);
  assert.equal(notifications.length, notificationCount + 1);
  assert.match(notifications.at(-1).message, /JSON Feed 专栏.*新增 1 条内容/);

  routes.delete('https://github.blog/feed/');
  const partial = await api.commands.execute('guyantools.feed-aggregator.refresh-all');
  assert.equal(partial.result.refreshed.failed, 1);
  assert.equal(notifications.length, notificationCount + 2);
  assert.equal(notifications.at(-1).tone, 'warning');
  assert.match(notifications.at(-1).message, /1 个失败/);
  assert.ok(
    logs.some(
      (entry) =>
        entry.sourceId === 'src-rss' &&
        entry.level === 'error' &&
        entry.fetchedCount === 0 &&
        entry.durationMs >= 0 &&
        /HTTP 404/.test(entry.error)
    )
  );
  assert.doesNotMatch(main.allText(), /1 个失败/);

  await main.click('nav-source-' + jsonFeedSource.id);
  await main.waitForText('Markdown 正文');
  const markdownBody = main.nodes().find((node) => node.props?.class === 'fa-reader__body');
  const markdownNodes = flatten(markdownBody);
  for (const tag of ['h4', 'strong', 'em', 'li', 'table']) {
    assert.ok(
      markdownNodes.some((node) => node.tag === tag),
      `Expected Markdown node ${tag}`
    );
  }
  assert.ok(markdownNodes.some((node) => node.text === 'const example = "<example>";'));
  assert.ok(markdownNodes.some((node) => node.text?.includes('<div>正文中的 HTML 标签</div>')));
  const markdownLinks = markdownNodes.filter((node) => node.props?.class === 'fa-markdown-link');
  assert.equal(markdownLinks.length, 1);
  main.clickNode(markdownLinks[0]);
  await delay(30);
  assert.equal(openedUrls.at(-1), 'https://feed.example.net/posts/other');
  assert.ok(main.nodes().some((node) => node.props?.['data-action-key'] === 'article-open-image'));
  assert.ok(main.nodes().some((node) => node.props?.['data-action-key'] === 'article-open-media'));

  const quietMock = createPluginMock({
    pluginId: manifest.id,
    permissions: manifest.permissions.filter((permission) => permission !== 'system.notifications'),
  });
  const quietController = new AbortController();
  t.after(() => {
    quietController.abort();
    quietMock.dispose();
  });
  quietMock.api.network.fetch = api.network.fetch;
  quietMock.api.system.showNotification = async (payload) => notifications.push(payload);
  await quietMock.api.storage.set('feed.sources.v1', [SAMPLE_SOURCES[2]]);
  await activate(
    quietMock.api,
    { ...(await quietMock.api.getContext()), runtime: manifest.runtime },
    quietController.signal
  );
  const quietRefresh = await quietMock.api.commands.execute(
    'guyantools.feed-aggregator.refresh-source',
    {
      sourceId: 'src-hacker-news',
    }
  );
  assert.equal(quietRefresh.result.ok, true);
  assert.equal(notifications.length, notificationCount + 2);
  await main.click('nav-settings');
  await main.typeValue('settings-tabs', 'sources', 'change');
  await main.click('edit-source-' + jsonFeedSource.id);
  await main.typeValue('form-refresh-interval', '1');
  await main.click('form-save');
  await main.waitForText('每 1 分钟更新');
  const getScheduledSource = async () =>
    (await api.storage.get('feed.sources.v1')).find((source) => source.id === jsonFeedSource.id);
  const scheduledSource = await getScheduledSource();
  assert.equal(scheduledSource.refreshIntervalMinutes, 1);
  assert.ok(scheduledSource.nextRefreshAt > Date.now());

  fetchedUrls.length = 0;
  await api.commands.execute(scheduledCommand);
  assert.deepEqual(fetchedUrls, []);

  const now = Date.now.bind(Date);
  let offsetMs = 60_001;
  // Keep the same clock through cleanup so Remote UI frame deadlines never jump backward.
  t.mock.method(Date, 'now', () => now() + offsetMs);
  api.system.showNotification = async (payload) => notifications.push(payload);
  await api.commands.execute(scheduledCommand);
  assert.deepEqual(fetchedUrls, [jsonFeedSource.url]);
  assert.equal(requestInputs.at(-1).headers['If-None-Match'], '"json-feed-v1"');
  const notModifiedSource = await getScheduledSource();
  assert.equal(notModifiedSource.lastStatusCode, 304);
  assert.equal(notModifiedSource.lastAddedCount, 0);
  assert.match(notifications.at(-1).message, /定时更新完成.*新增 0 条内容/);
  assert.ok(
    logs.some(
      (entry) =>
        entry.trigger === 'scheduled' &&
        entry.sourceId === jsonFeedSource.id &&
        entry.level === 'info' &&
        entry.fetchedCount === 0 &&
        entry.addedCount === 0
    )
  );
  assert.equal((await getScheduledSource()).nextRefreshAt, scheduledSource.nextRefreshAt + 60_000);
  const afterScheduled = notifications.length;
  await api.commands.execute(scheduledCommand);
  assert.equal(fetchedUrls.length, 1);
  assert.equal(notifications.length, afterScheduled);

  offsetMs += 60_001;
  const jsonRoute = routes.get(jsonFeedSource.url);
  routes.delete(jsonFeedSource.url);
  await api.commands.execute(scheduledCommand);
  assert.equal(fetchedUrls.length, 2);
  assert.equal(notifications.length, afterScheduled);
  assert.equal((await getScheduledSource()).lastStatus, 'error');
  assert.ok((await getScheduledSource()).nextRefreshAt > Date.now());
  routes.set(jsonFeedSource.url, jsonRoute);

  await main.click('toggle-source-' + jsonFeedSource.id);
  await main.waitForText('已停用「JSON Feed 专栏」');
  offsetMs += 60_001;
  await api.commands.execute(scheduledCommand);
  assert.equal(fetchedUrls.length, 2);

  // 在同一页面连续收起两栏，随后通过新启动的 worker 读取之前保存的状态。
  await main.click('nav-source-src-hacker-news');
  await main.waitForText('Local-First Feed Readers in 2026');
  const articleToRead = main
    .nodes()
    .find((node) => String(node.props?.['data-action-key'] ?? '').startsWith('source-item-'));
  assert.ok(articleToRead, 'Expected a source article to select before collapsing the list');
  main.clickNode(articleToRead);
  await main.waitForKey('toggle-article-list', true);
  await main.click('toggle-sidebar');
  await main.click('toggle-article-list');
  await main.waitForKey('toggle-sidebar', false);
  await main.waitForKey('toggle-article-list', false);
  const collapsedLayout = await api.storage.get('feed.layout.v1');
  assert.deepEqual(collapsedLayout, { sidebarCollapsed: true, listCollapsed: true });
  assert.ok(!main.nodes().some((node) => node.props?.class === 'fa-list-scroll'));
  assert.ok(main.nodes().some((node) => node.props?.class === 'fa-reader__article'));

  const reopened = createPluginMock({ pluginId: manifest.id, permissions: manifest.permissions });
  const reopenedController = new AbortController();
  t.after(() => {
    reopenedController.abort();
    reopened.dispose();
  });
  for (const key of ['feed.sources.v1', 'feed.items.v1', 'feed.layout.v1']) {
    await reopened.api.storage.set(key, await api.storage.get(key));
  }
  await activate(
    reopened.api,
    { ...(await reopened.api.getContext()), runtime: manifest.runtime },
    reopenedController.signal
  );
  reopened.dispatchRemote({
    type: 'mount',
    version: 1,
    sessionId: mainSession,
    widgetId: 'page:main',
    instanceId: 'main',
    pluginId: manifest.id,
    width: 1280,
    height: 820,
    colSpan: 12,
    rowSpan: 12,
    visible: true,
    interactive: true,
    theme: 'light',
    locale: 'zh-CN',
  });
  const reopenedPage = createHarness(reopened, mainSession, remoteErrors);
  await reopenedPage.waitForKey('toggle-sidebar', false);
  await reopenedPage.waitForKey('toggle-article-list', false);
  await reopenedPage.click('toggle-sidebar');
  await reopenedPage.click('toggle-article-list');
  await reopenedPage.waitForKey('nav-settings');
  await reopenedPage.waitForKey('toggle-article-list', true);
  assert.deepEqual(await reopened.api.storage.get('feed.layout.v1'), {
    sidebarCollapsed: false,
    listCollapsed: false,
  });

  assert.deepEqual(remoteErrors, []);

  // 6) 验证 AbortSignal 取消与会话销毁清理
  controller.abort();
  await delay(20);
  mock.clearCalls();
  mock.dispatchRemote({ type: 'dispose', sessionId: mainSession });
  assert.equal(mock.remoteTree(mainSession), undefined);
});
