// Executed in the shell renderer. Read only real Home layout, geometry and Shadow DOM.
async function exercise(action, total) {
  const viewport = document
    .querySelector('.comp-area')
    .closest('.comp-area-viewport')
    .shadowRoot.querySelector('[part=viewport]');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const steps = [];
  const latencyMs = [];
  const updated = new Set();
  const seen = new Set();

  function read() {
    const clip = viewport.getBoundingClientRect();
    const top = Math.max(0, clip.top),
      bottom = Math.min(innerHeight, clip.bottom);
    const left = Math.max(0, clip.left),
      right = Math.min(innerWidth, clip.right);
    return Array.from(document.querySelectorAll('.remote-plugin-widget'), (host) => {
      const box = host.getBoundingClientRect();
      const button = host.shadowRoot?.querySelector('button');
      const rect = button?.getBoundingClientRect();
      const text = host.shadowRoot?.textContent ?? '';
      const id = text.match(/bench-\d+/)?.[0];
      const count = Number(text.match(/Completed: (\d+)/)?.[1]);
      const visible =
        box.width > 0 &&
        box.height > 0 &&
        box.bottom > top &&
        box.top < bottom &&
        box.right > left &&
        box.left < right &&
        host.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      const usable =
        visible &&
        !host.hasAttribute('data-paused') &&
        rect?.width > 0 &&
        rect.height > 0 &&
        rect.top >= top &&
        rect.bottom <= bottom &&
        rect.left >= left &&
        rect.right <= right &&
        !button.disabled;
      return { host, button, id, count, visible, usable, width: box.width, height: box.height };
    });
  }

  async function waitFor(check, label) {
    const deadline = performance.now() + 10000;
    let rows;
    do {
      rows = read();
      if (check(rows)) return rows;
      await sleep(16);
    } while (performance.now() < deadline);
    throw Error(
      label +
        ' timed out: ' +
        JSON.stringify(
          rows.map(({ id, count, visible, usable }) => ({ id, count, visible, usable }))
        )
    );
  }

  async function settle() {
    return waitFor(
      (rows) =>
        rows.length === total &&
        rows.some((row) => row.usable) &&
        rows.every((row) => !row.visible || (row.id && Number.isFinite(row.count) && row.button)),
      'Remote snapshots'
    );
  }

  function record(rows) {
    const visible = rows.filter((row) => row.visible);
    for (const row of visible) seen.add(row.id);
    steps.push({
      scrollTop: viewport.scrollTop,
      maxScroll: viewport.scrollHeight - viewport.clientHeight,
      total: rows.length,
      rendered: rows.filter((row) => row.id).length,
      visible: visible.length,
      visibleIds: visible.map((row) => row.id),
      controls: rows.filter((row) => row.usable).length,
      cardSize: [visible[0].width, visible[0].height],
    });
  }

  async function click(row) {
    const start = performance.now();
    // Time the actual Shadow DOM mutation without a polling interval in the latency sample.
    await new Promise((resolve, reject) => {
      const root = row.host.shadowRoot;
      const observer = new MutationObserver(() => {
        const value = Number(root.textContent.match(/Completed: (\d+)/)?.[1]);
        if (value !== row.count + 1) return;
        latencyMs.push(performance.now() - start);
        clearTimeout(timer);
        observer.disconnect();
        resolve();
      });
      const timer = setTimeout(() => {
        observer.disconnect();
        reject(Error('Patch timed out for ' + row.id));
      }, 5000);
      observer.observe(root, { subtree: true, childList: true, characterData: true });
      row.button.click();
    });
    updated.add(row.id);
  }

  let rows = await settle();
  record(rows);
  if (action === 'updates') {
    // Sequential input makes unintended writes to a peer observable.
    const controls = rows.filter((row) => row.usable);
    const expected = new Map(controls.map((row) => [row.id, row.count]));
    for (let i = 0; i < 12; i++) {
      const id = controls[i % controls.length].id;
      const target = rows.find((row) => row.id === id && row.usable);
      if (!target) throw Error('Lost control ' + id);
      await click(target);
      expected.set(id, expected.get(id) + 1);
      rows = read();
      for (const [key, value] of expected) {
        if (!rows.some((row) => row.id === key && row.count === value))
          throw Error('Counter mismatch ' + key);
      }
      await sleep(45);
    }
  } else if (action === 'scroll') {
    const stride = Math.max(1, Math.floor(viewport.clientHeight / 2));
    while (true) {
      for (const row of rows) if (row.usable && !updated.has(row.id)) await click(row);
      const previous = viewport.scrollTop;
      const end = viewport.scrollHeight - viewport.clientHeight;
      if (previous >= end - 1) break;
      viewport.scrollTop = Math.min(end, previous + stride);
      await sleep(120);
      if (viewport.scrollTop <= previous) throw Error('Home did not scroll');
      rows = await settle();
      record(rows);
    }
    viewport.scrollTop = 0;
    await sleep(150);
    record(await settle());
  }
  return { steps, seen: [...seen], updated: [...updated], latencyMs };
}

function layout(total, plugins, columns = 3) {
  const { id: widgetId, size, layout } = plugins[0].contributes.widgets[0];
  const widgets = Array.from({ length: total }, (_, index) => {
    const col = 1 + (index % columns) * size.colSpan;
    const row = 1 + Math.floor(index / columns) * size.rowSpan;
    return {
      id: 'bench-' + (index + 1),
      label: 'Tasks ' + (index + 1),
      sourceType: 'plugin',
      widgetType: 'plugin',
      widgetConfig: { pluginId: plugins[index % plugins.length].id, widgetId, layout },
      col,
      row,
      ...size,
      preferredCol: col,
      preferredRow: row,
      priority: index + 1,
      color: '#357870',
      hidden: false,
    };
  });
  return {
    categories: [{ id: 'bench-home', label: 'Dashboard', icon: 'home', sortOrder: 0, widgets }],
  };
}

module.exports = { exercise, layout };
