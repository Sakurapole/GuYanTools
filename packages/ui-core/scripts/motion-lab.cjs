// Run with Electron after building ui-core. No desktop profile or preload is needed.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-motion-'));
app.setPath('userData', profile);
const dist = pathToFileURL(path.resolve(__dirname, '../dist')).href;
async function run() {
  await app.whenReady();
  const win = new BrowserWindow({
    show: false,
    width: 1100,
    height: 820,
    webPreferences: { offscreen: true, backgroundThrottling: false },
  });
  const wc = win.webContents;
  wc.setFrameRate(60);
  wc.on('paint', () => {});
  const page = path.join(profile, 'test.html');
  fs.writeFileSync(
    page,
    `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${dist}/tokens.css"><link rel="stylesheet" href="${dist}/overlay.css"><body><script type="module">import {defineCustomElements} from '${dist}/loader.js';defineCustomElements()</script>`
  );
  const errors = [];
  wc.on('console-message', (e) => {
    if (e.level === 'error') {
      console.error(e.message);
      errors.push(e.message);
    }
  });
  await wc.loadFile(page);
  wc.debugger.attach('1.3');
  const send = (method, args) => wc.debugger.sendCommand(method, args);
  await send('Performance.enable');
  const metrics = async () =>
    Object.fromEntries(
      (await send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value])
    );
  const evaluate = (fn, ...args) =>
    wc.executeJavaScript(`(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`);
  console.log('Electron', process.versions.electron);
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  for (const [duration, easing] of [
    [140, 'ease'],
    [140, 'cubic-bezier(.2,.8,.2,1)'],
    [180, 'cubic-bezier(.25,1.12,.42,1)'],
    [260, 'cubic-bezier(.34,1.56,.64,1)'],
  ]) {
    const before = await metrics();
    const result = await evaluate(
      async (ms, easing) => {
        const tick = () => new Promise(requestAnimationFrame);
        const el = document.createElement('gt-switch');
        document.body.replaceChildren(el);
        await tick();
        await tick();
        const thumb = el.shadowRoot.querySelector('span');
        thumb.style.transition = `transform ${ms}ms ${easing}`;
        const start = thumb.getBoundingClientRect().left;
        let max = 0,
          first = 0,
          at = performance.now(),
          frames = [];
        el.checked = true;
        while (performance.now() - at < ms + 80) {
          await tick();
          const x = thumb.getBoundingClientRect().left - start;
          if (!first && x > 0) first = performance.now() - at;
          max = Math.max(x, max);
          frames.push(performance.now());
        }
        el.checked = false;
        await tick();
        await tick();
        el.checked = true;
        await new Promise((r) => setTimeout(r, ms + 60));
        const gaps = frames.slice(1).map((v, i) => v - frames[i]);
        return {
          transition: getComputedStyle(thumb).transition,
          max,
          first,
          end: thumb.getBoundingClientRect().left - start,
          maxGap: Math.max(...gaps),
        };
      },
      duration,
      easing
    );
    console.log(duration, result, 'layouts', (await metrics()).LayoutCount - before.LayoutCount);
  }
  for (const scale of [false, true]) {
    const before = await metrics();
    const error = await evaluate(async (scale) => {
      const el = document.createElement('gt-tabs');
      el.items = [
        { value: '1', label: 'SSH' },
        { value: '2', label: '传输中的文件 (34)' },
      ];
      el.value = '1';
      document.body.replaceChildren(el);
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(250);
      const line = el.shadowRoot.querySelector('.indicator');
      const [first, last] = el.shadowRoot.querySelectorAll('button');
      const a = first.getBoundingClientRect(),
        b = last.getBoundingClientRect();
      // Both variants have the same end points, interruption timing and easing.
      line.style.transition = 'none';
      line.style.width = `${a.width}px`;
      line.style.transform = 'none';
      line.getBoundingClientRect();
      line.style.transition = 'transform 180ms ease, width 180ms ease';
      line.style.transform = `translateX(${b.left - a.left}px) scaleX(${scale ? b.width / a.width : 1})`;
      if (!scale) line.style.width = `${b.width}px`;
      await wait(280);
      return (
        line.getBoundingClientRect().right -
        el.shadowRoot.querySelectorAll('button')[1].getBoundingClientRect().right
      );
    }, scale);
    console.log(scale ? 'scale' : 'width', {
      error,
      layouts: (await metrics()).LayoutCount - before.LayoutCount,
    });
  }
  for (const reduce of [false, true]) {
    await send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }],
    });
    const result = await evaluate(async (reduce) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const check = (ok, msg) => {
        if (!ok) throw Error(msg);
      };
      document.body.replaceChildren();
      document.documentElement.className = reduce ? 'dark' : 'light';
      const items = [
        { id: 'a', label: '文件' },
        { id: 'b', label: '同步' },
        { id: 'c', label: '保存' },
      ];
      const mount = (name, props = {}) => {
        const el = Object.assign(document.createElement('gt-' + name), props);
        document.body.append(el);
        return el;
      };
      const get = (el, selector) => el.shadowRoot.querySelector(selector);
      const press = (el, key, type = 'keydown') =>
        el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
      const morph = mount('morph-icon');
      const number = mount('animated-number', { value: 2 });
      const layout = mount('shared-layout');
      const tile = document.createElement('div');
      tile.dataset.key = 'a';
      tile.textContent = 'SSH';
      layout.append(tile);
      const dock = mount('magnetic-dock', { items });
      const spot = mount('spotlight');
      spot.textContent = 'Spotlight';
      const palette = mount('command-palette', { items });
      const ring = mount('progress-ring', { value: 90 });
      const water = mount('liquid-progress', { value: 77 });
      const wave = mount('activity-wave', { samples: Array(140).fill(0.36) });
      const text = mount('stream-text', { text: '数据', streaming: true });
      const loading = mount('skeleton-morph', { loading: true });
      const list = mount('reorder-list', { items });
      const card = mount('expandable-card');
      card.textContent = '工作区';
      const radial = mount('radial-menu', { items });
      const stack = mount('toast-stack', {
        items: items.map((i) => ({ id: i.id, message: i.label, undoLabel: '撤销' })),
      });
      const confirm = mount('action-confirm', { holdMs: 300 });
      const timeline = mount('animated-timeline', { steps: ['a', 'b'] });
      const compare = mount('compare-slider');
      const beacon = mount('status-beacon', { status: 'connecting' });
      const burst = mount('completion-burst');
      await wait(120);
      const all = Array.from(document.body.children);
      check(
        all.length === 20 && all.every((el) => el.shadowRoot?.childElementCount),
        'shadow registration'
      );
      check(getComputedStyle(ring).getPropertyValue('--timing').trim(), 'shared stylesheet');
      const activations = [];
      for (const el of [dock, palette, radial])
        el.addEventListener('gt-activate', (e) => activations.push(e.detail.id));
      morph.shape = 'pause';
      number.value = 777;
      ring.value = 120;
      water.value = 0;
      text.text += '✓';
      loading.loading = false;
      timeline.current = 1;
      beacon.status = 'online';
      get(dock, 'button').click();
      get(spot, 'div').dispatchEvent(new PointerEvent('pointermove', { clientX: 45, clientY: 55 }));
      const input = get(palette, 'input');
      press(input, 'ArrowDown');
      await wait(50);
      press(input, 'Enter');
      input.value = '文件';
      input.dispatchEvent(new Event('input'));
      get(radial, 'button').click();
      await wait(60);
      get(radial, '[part=item]').click();
      check(activations.join('') === 'aba', 'activation ' + activations.join());
      const handle = get(list, 'button');
      const orders = [];
      list.addEventListener('gt-reorder', (e) => orders.push(e.detail.order.join('')));
      handle.focus();
      press(handle, 'ArrowUp');
      press(handle, 'ArrowDown');
      get(card, 'button').click();
      get(stack, 'button').click();
      const range = get(compare, 'input');
      range.value = '84';
      range.dispatchEvent(new Event('input'));
      await layout.capture();
      tile.style.marginLeft = '80px';
      await layout.play();
      check(!!tile.getAnimations().length !== reduce, 'FLIP');
      number.value = 43;
      await burst.celebrate();
      const hold = get(confirm, 'button');
      let confirmed = 0;
      confirm.addEventListener('gt-confirm', () => confirmed++);
      press(hold, ' ');
      press(hold, ' ', 'keyup');
      await wait(330);
      press(hold, 'Enter');
      press(hold, 'Escape');
      await wait(320);
      press(hold, ' ');
      confirm.disabled = true;
      await wait(330);
      confirm.disabled = false;
      await wait(45);
      check(confirmed === 0, 'cancel');
      press(hold, 'Enter');
      await wait(100);
      check(!confirmed && hold.textContent.includes('保持按住'), 'premature confirmation');
      if (reduce) check(getComputedStyle(get(confirm, 'i')).display === 'none', 'reduced hold');
      await wait(240);
      check(confirmed === 1, 'confirm');
      check(get(morph, 'path').getAttribute('d').includes('16 5'), 'morph');
      check(get(number, '[aria-hidden]').textContent === '43', 'interrupt number');
      check(reduce || spot.style.getPropertyValue('--spot-x'), 'pointer');
      check(palette.shadowRoot.querySelectorAll('[role=option]').length === 1, 'filter');
      check(
        get(ring, 'circle+circle').getAttribute('stroke-dashoffset') === '0' &&
          get(ring, 'b').textContent === '完成',
        'ring'
      );
      check(!get(water, 'svg') && wave.shadowRoot.querySelectorAll('i').length === 128, 'wave');
      check(
        get(text, 'div').textContent.endsWith('✓') && !get(loading, '[part=content]').inert,
        'loading'
      );
      check(list.items[1].id === 'a' && list.shadowRoot.activeElement === handle, 'order/focus');
      check(card.expanded && !radial.open && stack.expanded, 'open');
      check(orders.join() === 'bac' && items[0].id === 'a', 'order bounds');
      let undo = false;
      stack.addEventListener('gt-dismiss', (e) => (undo = e.detail.undo));
      get(stack, 'article button').focus();
      get(stack, 'article button').click();
      await wait(50);
      check(
        stack.shadowRoot.activeElement?.closest('article')?.dataset.key === 'b',
        'restore toast focus'
      );
      check(undo, 'undo');
      check(stack.items.length === 2, 'dismiss');
      check(
        get(timeline, '[aria-current]').textContent.includes('b') && compare.value === 84,
        'step/slider'
      );
      check(get(beacon, 'span').textContent === '已连接' && !!get(burst, 'i') !== reduce, 'status');
      press(input, 'Escape');
      await wait(50);
      check(palette.shadowRoot.querySelectorAll('[role=option]').length === 3, 'clear search');
      if (reduce) check(!document.getAnimations().length, 'reduced animations');
      press(hold, ' ');
      confirm.remove();
      await wait(340);
      check(confirmed === 1, 'confirm disconnected');
      const scroll = mount('scrollbar', { y: true, x: false });
      scroll.style.cssText = 'height:90px;width:200px';
      const field = document.createElement('input');
      const block = document.createElement('div');
      block.style.height = '420px';
      scroll.append(field, block);
      await wait(70);
      field.focus();
      const view = get(scroll, '.viewport'),
        rail = get(scroll, '.rail');
      const width = view.clientWidth;
      view.scrollTop = 12;
      await wait(220);
      check(getComputedStyle(rail).opacity === '1', 'scroll shown');
      await wait(490);
      check(
        !scroll.classList.contains('is-scrolling') &&
          getComputedStyle(rail).opacity === '0' &&
          width === view.clientWidth,
        'hide'
      );
      const tabs = mount('tabs', {
        items: items.map((i) => ({
          value: i.id,
          label: i.label + i.id.repeat(i.id === 'b' ? 12 : 1),
        })),
        value: 'a',
      });
      const edges = [];
      for (const variant of ['line', 'segmented']) {
        tabs.variant = variant;
        tabs.value = 'b';
        await wait(65);
        check(
          get(tabs, '.indicator').getBoundingClientRect().width <=
            tabs.getBoundingClientRect().width + 1,
          'variant overshoot'
        );
        tabs.value = 'c';
        await wait(275);
        const active = get(tabs, '[aria-selected=true]').getBoundingClientRect(),
          indicator = get(tabs, '.indicator').getBoundingClientRect();
        const error = Math.max(
          Math.abs(active.left - indicator.left),
          Math.abs(active.right - indicator.right)
        );
        edges.push(error);
        check(error < 1, 'tabs ' + variant + ' ' + error);
      }
      document.body.replaceChildren();
      await wait(80);
      return { components: all.length, reduce, edges, animations: document.getAnimations().length };
    }, reduce);
    console.log(result);
  }
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await send('HeapProfiler.collectGarbage');
  const before = await metrics();
  const stats = await evaluate(async () => {
    const gaps = [],
      tasks = [];
    const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
    observer.observe({ type: 'longtask' });
    for (let k = 0; k < 4; k++) {
      const els = Array.from({ length: 60 }, (_, i) => {
        const el = document.createElement(i % 2 ? 'gt-progress-ring' : 'gt-animated-number');
        el.value = 1;
        return el;
      });
      document.body.replaceChildren(...els);
      await new Promise((r) => setTimeout(r, 100));
      await new Promise(requestAnimationFrame);
      let t = performance.now();
      for (let j = 0; j < 22; j++) {
        if (j % 6 === 0) els.forEach((el) => (el.value = 98 - j));
        await new Promise(requestAnimationFrame);
        const n = performance.now();
        gaps.push(n - t);
        t = n;
      }
      document.body.replaceChildren();
      await new Promise((r) => setTimeout(r, 100));
    }
    observer.disconnect();
    gaps.sort((a, b) => a - b);
    return {
      p50: gaps[44],
      p95: gaps[83],
      max: gaps.at(-1),
      over25: gaps.filter((x) => x > 25).length,
      longTasks: tasks.length,
    };
  });
  await send('HeapProfiler.collectGarbage');
  const after = await metrics();
  console.log(
    'stress',
    stats,
    'deltas',
    Object.fromEntries(
      [
        'LayoutCount',
        'RecalcStyleCount',
        'TaskDuration',
        'JSHeapUsedSize',
        'Nodes',
        'JSEventListeners',
      ].map((k) => [k, after[k] - before[k]])
    )
  );
  const idle = await metrics();
  await new Promise((r) => setTimeout(r, 1000));
  const quiet = await metrics();
  console.log('idle task ms/1s', (quiet.TaskDuration - idle.TaskDuration) * 1000);
  if (process.argv.includes('--trace')) {
    const records = [];
    const finished = new Promise((resolve) => {
      wc.debugger.on('message', (_, method, params) => {
        if (method === 'Tracing.dataCollected') records.push(...params.value);
        if (method === 'Tracing.tracingComplete') resolve();
      });
    });
    await send('Tracing.start', {
      categories: 'devtools.timeline,cc',
      transferMode: 'ReportEvents',
    });
    await evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const tags = ['switch', 'progress-ring', 'animated-number', 'expandable-card'];
      const els = Array.from({ length: 16 }, (_, i) => document.createElement('gt-' + tags[i % 4]));
      for (const el of els)
        if (el.localName === 'gt-expandable-card') el.textContent = '工作区内容';
      document.body.replaceChildren(...els);
      await wait(200);
      for (const value of [62, 25, 84, 0]) {
        for (const el of els) {
          if ('checked' in el) el.checked = !el.checked;
          else if ('expanded' in el) el.expanded = !el.expanded;
          else el.value = value;
        }
        await wait(250);
      }
      document.body.replaceChildren();
    });
    await send('Tracing.end');
    await finished;
    for (const name of [
      'Layout',
      'Paint',
      'RasterTask',
      'Commit',
      'CompositeLayers',
      'DrawFrame',
    ]) {
      const events = records.filter((e) => e.name === name && e.ph === 'X');
      if (events.length)
        console.log(name, {
          events: events.length,
          totalMs: events.reduce((sum, e) => sum + e.dur, 0) / 1000,
        });
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
}
run().then(
  () => app.exit(0),
  (err) => {
    console.error(err);
    app.exit(1);
  }
);
