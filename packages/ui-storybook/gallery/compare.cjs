// End-to-end check of the actual Gallery controls, SSE acknowledgements and comparison dialog.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const root = path.resolve(__dirname, '../../..');
const out = path.join(root, 'output/native-port/gallery');
const { DEFAULT_THRESHOLDS, compareScene } = require('./visual-pixel.cjs');
const { readVisualScene } = require('./visual-dom.cjs');

function visualKitSlug(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function visualReportData(report) {
  return JSON.parse(
    JSON.stringify(report, (key, value) =>
      key === 'diffPoints' || key === 'overlays' ? undefined : value
    )
  );
}

function visualFailureLines(index, id, report) {
  const lines = [];
  for (const kit of Object.values(report.kits)) {
    const failed = kit.regions.filter((region) => !region.pass);
    lines.push(
      String(index).padStart(2, '0') +
        '-' +
        id +
        ' · ' +
        kit.name +
        ' · ' +
        (kit.pass ? 'PASS' : 'FAIL') +
        ' · regions ' +
        (kit.regions.length - failed.length) +
        '/' +
        kit.regions.length
    );
    for (const failure of kit.failures) {
      if (failure.source === 'dom')
        lines.push('  ' + kit.name + '/DOM.' + failure.name + ': ' + failure.message);
      else
        lines.push(
          '  ' +
            kit.name +
            '/' +
            failure.name +
            ': ' +
            failure.failures.join(', ') +
            ' (pixel=' +
            failure.pixelDiffRatio +
            ', color=' +
            failure.colorDelta +
            ')'
        );
    }
  }
  return lines;
}

// Measure the filled button, not the text width, border of the pane or the
// native viewport. Electron captures this comparison surface at scale factor 1.
function measureButton(image, { panes, color, expected, ring, switchCenter, labelBox, icon }) {
  const bitmap = image.toBitmap();
  const { width, height } = image.getSize();
  const [red, green, blue] = color.match(/\d+/g).map(Number);
  const results = {},
    focusPixels = {},
    centers = {},
    titles = {},
    iconPixels = {};
  for (const { name, x, y, w, h } of panes) {
    let left = width,
      right = -1,
      top = height;
    for (let row = Math.max(0, y); row < Math.min(height, y + h); row++) {
      for (let col = Math.max(0, x); col < Math.min(width, x + w); col++) {
        const i = (row * width + col) * 4;
        if (
          Math.max(
            Math.abs(bitmap[i] - blue),
            Math.abs(bitmap[i + 1] - green),
            Math.abs(bitmap[i + 2] - red)
          ) > 18
        )
          continue;
        left = Math.min(left, col);
        right = Math.max(right, col);
        top = Math.min(top, row);
      }
    }
    if (right < left) throw Error(`No primary fill detected: ${name}`);
    results[name] = right - left + 1;
    if (switchCenter != null) {
      const offset = (right + left + 1) / 2 - (x + w / 2);
      centers[name] = offset;
      // A correctly placed switch alone can hide a zero-width text measurement.
      const origin = Math.round(x + w / 2 + labelBox.x);
      const line = Math.round(y + h / 2 + labelBox.y);
      const background = (Math.round(y + 6) * width + origin) * 4;
      let end = 0;
      for (let r = line + 2; r < line + labelBox.h - 2; r++)
        for (let c = 0; c < labelBox.w; c++) {
          const i = (r * width + origin + c) * 4;
          if ([0, 1, 2].some((k) => Math.abs(bitmap[i + k] - bitmap[background + k]) > 64))
            end = Math.max(c, end);
        }
      titles[name] = end;
      if (end < (labelBox.elided ? labelBox.w * 0.8 : 50))
        throw Error('Missing setting title: ' + name + ' / ' + end);
      if (Math.abs(offset - switchCenter) > 3 || Math.abs(results[name] - expected) > 3)
        throw Error('Nested control moved or shrank: ' + name + ' / ' + offset);
    }
    if (icon) {
      const middle = Math.round((right + left) / 2);
      const cy = Math.round(y + h / 2);
      let ink = 0;
      for (let r = cy - 9; r < cy + 9; r++)
        for (let c = middle - 9; c < middle + 9; c++) {
          const i = (r * width + c) * 4;
          if (
            Math.max(
              Math.abs(bitmap[i] - blue),
              Math.abs(bitmap[i + 1] - green),
              Math.abs(bitmap[i + 2] - red)
            ) > 65
          )
            ink++;
        }
      iconPixels[name] = ink;
      if (ink < 12 || ink > 210) throw Error('Missing or oversized icon: ' + name + ' / ' + ink);
    }
    if (ring) {
      // Sample the center of the top edge, excluding rounded corners, the
      // interior fill and text. A missing ring must fail even if widths match.
      const middle = Math.round((left + right) / 2);
      const bg = (Math.round(y + 6) * width + middle) * 4;
      const target = ring
        .slice(0, 3)
        .reverse()
        .map((c, i) => c * ring[3] + bitmap[bg + i] * (1 - ring[3]));
      let hits = 0;
      for (let row = top - 5; row < top; row++)
        for (let col = middle - 4; col <= middle + 4; col++) {
          const i = (row * width + col) * 4;
          if (target.every((channel, k) => Math.abs(bitmap[i + k] - channel) < 12)) hits++;
        }
      if (hits < 6) throw Error(`No visible focus ring: ${name} (${hits} matching pixels)`);
      focusPixels[name] = hits;
    }
  }
  return {
    expected,
    widths: results,
    focusPixels,
    ...(icon ? { iconPixels } : {}),
    ...(switchCenter != null ? { switchCenter, centers, titles } : {}),
    maxDelta: Math.max(...Object.values(results).map((v) => Math.abs(v - expected))),
  };
}

async function capture(BrowserWindow) {
  const { start } = await import('./serve.mjs');
  const server = start(0);
  await once(server, 'listening');
  const win = new BrowserWindow({
    show: false,
    width: 1460,
    height: 950,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const wc = win.webContents;
  wc.on('paint', () => {});
  const errors = [];
  wc.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message);
  });
  const run = (fn, ...args) => wc.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`);
  const wait = async (fn, ms = 10000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (errors.length) throw Error(errors.join('\n'));
      if (await run(fn)) return;
      await delay(80);
    }
    throw Error(
      `Gallery timed out: ${fn}\n${await run(() => document.body.innerText.slice(-600))}`
    );
  };
  try {
    fs.mkdirSync(out, { recursive: true });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/#button`);
    await wait(() => !document.querySelector('#compare').hidden);
    await run(() => document.querySelector('#all').click());
    await wait(
      () =>
        !document.querySelector('#compare').disabled ||
        !!document.querySelector('.launch[data-state="error"]'),
      600000
    );
    if (await run(() => !!document.querySelector('.launch[data-state="error"]')))
      throw Error(await run(() => document.querySelector('#events').textContent));
    const moon = {
      label: '',
      icon: 'moon',
      shape: 'circle',
      variant: 'primary',
      hovered: true,
      pressed: true,
    };
    const initialReduce = await run(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    const cases = [
      ['button', { label: 'Save changes to the workspace', prefix: '+', suffix: '-' }],
      ['icon-button', { icon: '+', label: '', variant: 'primary', shape: 'circle' }],
      ['checkbox', { checked: false, indeterminate: true }],
      ['switch', { checked: true }],
      ['radio', { checked: true }],
      ['button', { label: 'Disabled', disabled: true, variant: 'secondary' }],
      [
        'button',
        { label: '保存到 Workspace', prefix: 'check', suffix: 'arrow-right', focused: true },
      ],
      [
        'icon-button',
        { label: '', icon: 'close', shape: 'circle', variant: 'primary', focused: true },
      ],
      ['switch', { checked: false, focused: true }],
      [
        'setting-row',
        { label: 'Synchronize all recent changes to this workspace automatically', checked: true },
      ],
      ['button', { label: 'Open', prefix: 'folder', suffix: 'align-left', hovered: true }],
      ['icon-button', moon],
      [
        'setting-row',
        { label: 'Automatic sync', hint: '', value: '', bordered: false, checked: true },
      ],
      ['icon-button', { label: '', icon: 'folder', variant: 'primary' }],
      ['button', { label: 'Save changes', pressed: true, prefix: 'check' }],
      ['icon-button', { ...moon, reducedMotion: true }],
    ];
    const metrics = [];
    const visualReports = [];
    let pressedInk;
    for (const [i, [id, values]] of cases.entries()) {
      await run((id) => {
        location.hash = id;
      }, id);
      await wait(() => document.querySelector('h1 span').textContent === location.hash.slice(1));
      await run(
        (values, dark) => {
          const $ = (s) => document.querySelector(s);
          $('#reset').click();
          $('[data-impl="generated"]').click();
          if (document.documentElement.classList.contains('dark') !== dark) $('#theme').click();
          for (const [key, value] of Object.entries(values)) {
            if (key === 'reducedMotion') {
              if ($('#motion').getAttribute('aria-pressed') !== String(value)) $('#motion').click();
              continue;
            }
            const input = $(`#controls [name="${key}"]`);
            if (
              ['prefix', 'suffix', 'icon'].includes(key) &&
              !Array.from(input.list.options).some((o) => o.value === value)
            )
              throw Error('Missing vector choice in Gallery: ' + value);
            if (typeof value === 'boolean') input.checked = value;
            else input.value = value;
            input.dispatchEvent(new Event('input'));
          }
        },
        values,
        i % 2 === 1
      );
      await wait(
        () =>
          !document.querySelector('#compare').disabled &&
          [...document.querySelectorAll('.launch small')].every((el) =>
            el.textContent.includes('自动生成')
          )
      );
      if (i === 0)
        fs.writeFileSync(path.join(out, 'overview.png'), (await wc.capturePage()).toPNG());
      await run(() => document.querySelector('#compare').click());
      await wait(
        () =>
          document.querySelector('dialog').open &&
          document.querySelectorAll('#panes img').length === 3 &&
          [...document.querySelectorAll('#panes img')].every((im) => im.naturalWidth > 0) &&
          document
            .querySelector('#panes iframe')
            ?.contentDocument?.querySelector('main > *')
            ?.shadowRoot?.querySelector('[part="base"]')
      );
      // Wait past Web CSS transitions, including the hover lift.
      await delay(values.hovered || values.pressed ? 320 : 160);
      const rect = await run(() => {
        const { x, y, width, height } = document.querySelector('dialog').getBoundingClientRect();
        return {
          x: Math.floor(x),
          y: Math.floor(y),
          width: Math.ceil(width),
          height: Math.ceil(height),
        };
      });
      const image = await wc.capturePage(rect);
      const file = path.join(out, `${i + 1}-${id}.png`);
      fs.writeFileSync(file, image.toPNG());
      console.log('Compared', file);
      if (['button', 'icon-button', 'setting-row'].includes(id) && !values.disabled) {
        const geometry = await run(
          (rect, values) => {
            const doc = document.querySelector('#panes iframe').contentDocument;
            const row = doc.querySelector('gt-setting-row');
            const host = row
              ? row.querySelector('gt-switch').shadowRoot.querySelector('button')
              : doc.querySelector('gt-button,gt-icon-button');
            let switchCenter, labelBox;
            if (row) {
              const slot = row.shadowRoot.querySelector('[part="control"] slot');
              const label = row.shadowRoot.querySelector('[part="label"]');
              if (slot.assignedElements()[0] !== host.getRootNode().host)
                throw Error('Nested switch not assigned to default slot');
              if (
                values.label.length > 40 &&
                !(
                  label.scrollWidth > label.clientWidth &&
                  getComputedStyle(label).textOverflow === 'ellipsis'
                )
              )
                throw Error('Long title was not elided');
              const title = label.getBoundingClientRect();
              const { clientWidth, clientHeight } = doc.documentElement;
              labelBox = {
                x: title.x - clientWidth / 2,
                y: title.y - clientHeight / 2,
                w: title.width,
                h: title.height,
                elided: label.scrollWidth > label.clientWidth,
              };
              const bounds = host.getBoundingClientRect();
              switchCenter = bounds.x + bounds.width / 2 - doc.documentElement.clientWidth / 2;
            }
            if (values.icon && !host.querySelector('svg path')?.getAttribute('d'))
              throw Error('Unregistered icon: ' + values.icon);
            const panes = Array.from(document.querySelectorAll('#panes figure'), (figure) => {
              const { x, y, width, height } = figure.querySelector('div').getBoundingClientRect();
              return {
                name: figure.querySelector('figcaption').textContent.split(' · ')[0],
                x: Math.round(x - rect.x),
                y: Math.round(y - rect.y),
                w: Math.round(width),
                h: Math.round(height),
              };
            });
            const style = host.ownerDocument.defaultView.getComputedStyle(host);
            if (values.hovered && host.localName === 'gt-button') {
              const swatch = doc.body.appendChild(doc.createElement('span'));
              swatch.style.color = style.getPropertyValue('--gt-color-primary-action-hover');
              const hover = doc.defaultView.getComputedStyle(swatch).color;
              swatch.remove();
              if (style.backgroundColor !== hover)
                throw Error('Web preview is missing its hover fill');
            }
            const ring = host.hasAttribute('data-preview-focus')
              ? style.boxShadow
                  .match(/rgba\(([^)]+)\)/)?.[1]
                  .split(',')
                  .map(Number)
              : null;
            if (host.hasAttribute('data-preview-focus') && ring?.length !== 4)
              throw Error('No Web focus shadow');
            return {
              panes,
              switchCenter,
              labelBox,
              icon: values.icon,
              color: style.backgroundColor,
              expected: host.getBoundingClientRect().width,
              ring,
            };
          },
          rect,
          values
        );
        const measurement = measureButton(image, geometry);
        if (values.icon === 'moon' && !initialReduce) {
          if (!values.reducedMotion) pressedInk = measurement.iconPixels;
          else
            for (const [name, ink] of Object.entries(measurement.iconPixels)) {
              if (!(ink > pressedInk[name]))
                throw Error('Reduced motion did not remove icon compression: ' + name);
            }
        }
        metrics.push({ file: path.basename(file), ...measurement });
        console.log('Measured', measurement);
      }
      await run(() => document.querySelector('#dismiss').click());
      if (id === 'setting-row') {
        await run(() =>
          document
            .querySelector('#canvas')
            .contentDocument.querySelector('gt-setting-row > gt-switch')
            .shadowRoot.querySelector('button')
            .click()
        );
        await wait(
          () =>
            !document.querySelector('[name="checked"]').checked &&
            !document.querySelector('#compare').disabled
        );
      }
      if (id === 'checkbox') {
        await run(() =>
          document
            .querySelector('#canvas')
            .contentDocument.querySelector('gt-checkbox')
            .shadowRoot.querySelector('input')
            .click()
        );
        await wait(
          () =>
            document.querySelector('[name="checked"]').checked &&
            !document.querySelector('[name="indeterminate"]').checked &&
            !document.querySelector('#compare').disabled
        );
      }
    }
    fs.writeFileSync(path.join(out, 'metrics.json'), JSON.stringify(metrics, null, 2) + '\n');
    if (metrics[0].maxDelta > 3)
      throw Error('Long button differs from Web by more than 3 logical pixels');

    // The first three visual cases intentionally use the catalog defaults. The
    // Gallery story owns composition; this runner only reads the resulting DOM.
    const { stories } = await import('./catalog.mjs');
    const defaults = (id) => structuredClone(stories.find((story) => story.id === id).props);
    const visualCases = [
      [17, 'card', defaults('card')],
      [18, 'toolbar', defaults('toolbar')],
      [19, 'panel-header', defaults('panel-header')],
    ];
    const { nativeImage } = require('electron');
    for (const [index, id, values] of visualCases) {
      await run((storyId) => {
        location.hash = storyId;
      }, id);
      await wait(() => document.querySelector('h1 span').textContent === location.hash.slice(1));
      await run(
        (dark) => {
          document.querySelector('#reset').click();
          if (document.documentElement.classList.contains('dark') !== dark)
            document.querySelector('#theme').click();
        },
        index % 2 === 0
      );
      await wait(
        () =>
          (() => {
            const source = JSON.parse(document.querySelector('#source').textContent);
            const title = source.implementation === 'generated' ? '自动生成' : '手写实现';
            return (
              !document.querySelector('#compare').disabled &&
              [...document.querySelectorAll('.launch small')].every((el) =>
                el.textContent.includes(title)
              )
            );
          })(),
        30000
      );
      // hidden is presentation-only for manual stories; programmatic click keeps
      // this check independent from future Gallery button visibility policy.
      await run(() => document.querySelector('#compare').click());
      await wait(
        () =>
          document.querySelector('dialog').open &&
          document.querySelectorAll('#panes img').length === 3 &&
          [...document.querySelectorAll('#panes img')].every((im) => im.naturalWidth > 0) &&
          document
            .querySelector('#panes iframe')
            ?.contentDocument?.querySelector('main > *')
            ?.shadowRoot?.querySelector('[part="base"]')
      );
      await delay(160);
      const rect = await run(() => {
        const { x, y, width, height } = document.querySelector('dialog').getBoundingClientRect();
        return {
          x: Math.floor(x),
          y: Math.floor(y),
          width: Math.ceil(width),
          height: Math.ceil(height),
        };
      });
      const scene = await run(readVisualScene, rect, id, values);
      const image = await wc.capturePage(rect);
      const report = compareScene(image, scene, DEFAULT_THRESHOLDS);
      const diffImages = {};
      for (const [kit, overlay] of Object.entries(report.overlays)) {
        const file = path.join(out, index + '-' + id + '-' + visualKitSlug(kit) + '-diff.png');
        fs.writeFileSync(
          file,
          nativeImage
            .createFromBitmap(overlay.data, { width: overlay.width, height: overlay.height })
            .toPNG()
        );
        diffImages[kit] = path.basename(file);
      }
      const reportData = visualReportData(report);
      reportData.index = index;
      reportData.component = id;
      reportData.diffImages = diffImages;
      visualReports.push(reportData);
      fs.writeFileSync(
        path.join(out, 'visual-report.json'),
        JSON.stringify({ thresholds: DEFAULT_THRESHOLDS, cases: visualReports }, null, 2) + '\n'
      );
      for (const line of visualFailureLines(index, id, report)) console.log('Visual ' + line);
      await run(() => document.querySelector('#dismiss').click());
      if (!report.pass) {
        throw Error(
          'Visual regression blocked for ' +
            index +
            '-' +
            id +
            '\n' +
            visualFailureLines(index, id, report).join('\n')
        );
      }
    }

    // Keep the existing manual implementation fallback and close-all check.
    await run(() => {
      location.hash = 'state-card';
    });
    await wait(
      () =>
        document.querySelector('#implementation').hidden &&
        JSON.parse(document.querySelector('#source').textContent).implementation === 'manual' &&
        [...document.querySelectorAll('.launch small')].every((el) =>
          el.textContent.includes('手写实现')
        )
    );
    await run(() => document.querySelector('#all').click());
    await wait(() => document.querySelectorAll('.launch[data-state="closed"]').length === 3);
    if (errors.length) throw Error(errors.join('\n'));
  } finally {
    win.destroy();
    server.closeAllConnections();
    server.close();
  }
}

if (process.platform !== 'win32') throw Error('Gallery comparison requires a Windows desktop');
if (!process.versions.electron) {
  const { createRequire } = require('node:module');
  const { spawnSync } = require('node:child_process');
  const electron = createRequire(path.join(root, 'desktop/package.json'))('electron');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-compare-'));
  try {
    const result = spawnSync(electron, [__filename, tmp], { stdio: 'inherit', windowsHide: true });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    if (
      path.dirname(tmp) === path.resolve(os.tmpdir()) &&
      path.basename(tmp).startsWith('gt-compare-')
    )
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
} else {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', process.argv[2]);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.on('window-all-closed', () => {});
  app
    .whenReady()
    .then(() => capture(BrowserWindow))
    .then(
      () => app.exit(0),
      (err) => {
        console.error(err);
        app.exit(1);
      }
    );
}
