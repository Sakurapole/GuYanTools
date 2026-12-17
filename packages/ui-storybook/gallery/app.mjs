import {
  validControl,
  kits,
  stories,
  options,
  updateProps,
  generatedStories,
  implementationFor,
} from './catalog.mjs';
import { icons } from './vectors.mjs';
const $ = (selector) => document.querySelector(selector);
const create = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const canvas = $('#canvas'),
  log = $('#events'),
  nav = $('#catalog'),
  search = $('#search');
// Keep arbitrary text fallback while offering exactly the compiled icon keys.
const iconOptions = create('datalist');
iconOptions.id = 'vector-keys';
for (const key of Object.keys(icons)) iconOptions.append(new Option(key, key));
document.body.append(iconOptions);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const motion = $('#motion');
function updateMotion() {
  const active = localStorage.getItem('gallery-reduce') ?? String(reduced.matches);
  motion.setAttribute('aria-pressed', active);
  document.documentElement.classList.toggle('reduce', active === 'true');
  if (props) {
    props.reducedMotion = active === 'true';
    sync();
  }
}
motion.onclick = () => {
  localStorage.setItem('gallery-reduce', String(motion.getAttribute('aria-pressed') !== 'true'));
  updateMotion();
};
reduced.addEventListener('change', updateMotion);
let dark = localStorage.getItem('gallery-theme') === 'dark';
let story,
  props,
  revision = 0,
  session,
  queue = Promise.resolve();
const windows = new Map();
const compare = $('#compare'),
  comparison = $('#comparison'),
  panes = $('#panes');
let comparisonAvailable = false,
  capturing = false;
function updateComparison() {
  compare.hidden = !comparisonAvailable || !generatedStories.includes(story?.id);
  const ready = [...windows.values()].every(
    (row) => row.dataset.state === 'ready' && Number(row.dataset.revision) === revision
  );
  compare.disabled = !ready || capturing;
  compare.title = ready ? '读取当前三个 Gallery 窗口的画面' : '请先打开并连接三个原生窗口';
  compare.textContent = capturing ? '读取中…' : '四端对照';
}
$('#dismiss').onclick = () => comparison.close();
comparison.onclose = () => panes.replaceChildren();
compare.onclick = async () => {
  const current = revision,
    token = session,
    original = props;
  capturing = true;
  updateComparison();
  try {
    const reply = await fetch('/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Gallery-Session': token },
      body: JSON.stringify({ type: 'compare', revision: current }),
    });
    if (!reply.ok) throw Error('无法读取画面，请恢复三个原生窗口并重试。');
    const frames = await reply.json();
    if (current !== revision || session !== token || original !== props) return;
    $('#comparison-title').textContent =
      `${story.title} · ${titleFor(implementation())} · ${dark ? '深色' : '浅色'}`;
    const pane = (name, content, width) => {
      const item = create('figure'),
        frame = create('div');
      content.style.width = width + 'px';
      frame.append(content);
      item.append(create('figcaption', name), frame);
      panes.append(item);
    };
    const web = create('iframe');
    web.title = 'Web Components 对照';
    web.inert = true;
    web.onload = () =>
      web.contentWindow.postMessage(
        { component: story.id, props, dark, reset: true },
        location.origin
      );
    web.src = '/canvas.html';
    pane('Web Components', web, frames.slint.width);
    for (const [kit, name] of Object.entries(kits)) {
      const frame = frames[kit],
        image = create('img');
      image.src = 'data:image/png;base64,' + frame.png;
      image.alt = name + ' 当前窗口';
      pane(`${name} · ${Math.round((frame.dpi / 96) * 100)}%`, image, frame.width);
    }
    comparison.showModal();
  } catch (error) {
    if (current === revision) $('#connection').textContent = error.message;
  } finally {
    capturing = false;
    updateComparison();
  }
};
let requested = 'manual';
const implementation = () => implementationFor(story.id, requested);
const titleFor = (mode) => (mode === 'generated' ? '自动生成' : '手写实现');
function storyData() {
  return {
    type: 'story',
    component: story.id,
    implementation: implementation(),
    props,
    dark,
    revision,
  };
}
function showImplementation() {
  const group = $('#implementation');
  group.hidden = !generatedStories.includes(story.id);
  for (const button of group.children)
    button.setAttribute('aria-pressed', button.dataset.impl === implementation());
  for (const row of windows.values()) {
    if (row.dataset.state === 'ready') row.querySelector('small').textContent = '同步中…';
  }
}
for (const button of $('#implementation').children) {
  button.onclick = () => {
    if (button.dataset.impl === requested) return;
    requested = button.dataset.impl;
    showImplementation();
    sync(false, false);
  };
}
function record(kit, name, detail) {
  const li = create('li');
  li.append(
    create('time', new Date().toLocaleTimeString('en-GB')),
    create('b', kit),
    create('code', name),
    create('span', detail == null ? '' : JSON.stringify(detail))
  );
  log.prepend(li);
  if (log.childElementCount > 200) log.lastChild.remove();
  $('#count').textContent = log.childElementCount;
}
function post(message) {
  if (!session) return;
  const body = JSON.stringify(message),
    token = session;
  queue = queue
    .then(async () => {
      if (session !== token) return;
      const res = await fetch('/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Gallery-Session': token },
        body,
      });
      if (!res.ok) throw Error('本机服务返回 ' + res.status);
    })
    .catch((error) => {
      $('#connection').textContent = error.message;
    });
}
function showCanvas(reset = false) {
  canvas.contentWindow.postMessage({ component: story.id, props, dark, reset }, location.origin);
}
function sync(reset = false, web = true) {
  ++revision;
  if (comparison.open) comparison.close();
  updateComparison();
  const data = storyData();
  $('#source').textContent = JSON.stringify(data, null, 2);
  if (web) showCanvas(reset);
  post(data);
}
function paintTheme() {
  document.documentElement.classList.toggle('dark', dark);
  $('#theme').textContent = dark ? '浅色模式' : '深色模式';
  localStorage.setItem('gallery-theme', dark ? 'dark' : 'light');
}
$('#theme').onclick = () => {
  dark = !dark;
  paintTheme();
  sync();
};
$('#grid').onclick = () => $('#grid').setAttribute('aria-pressed', canvas.classList.toggle('dots'));
canvas.classList.add('dots');
function state(kit, status, message, mode) {
  const item = windows.get(kit);
  item.dataset.state = status;
  item.dataset.revision = status === 'ready' ? revision : -1;
  updateComparison();
  const on = ['building', 'opening', 'ready'].includes(status);
  const button = item.querySelector('button');
  button.textContent = on ? '关闭' : '打开';
  button.setAttribute('aria-label', button.textContent + ' ' + kits[kit]);
  button.onclick = () => post({ type: on ? 'close' : 'open', kit });
  item.querySelector('small').textContent = {
    closed: '未打开',
    ready: '已连接 · ' + titleFor(mode),
    building: '编译中…',
    opening: '启动中…',
    error: '启动失败',
  }[status];
  if (message) {
    record(kits[kit], '启动失败', message);
    $('#connection').textContent = '请在事件面板查看错误详情。';
  }
  const active = [...windows.values()].some((w) => !['error', 'closed'].includes(w.dataset.state));
  $('#all').textContent = active ? '全部关闭' : '全部打开';
  $('#all').onclick = () => {
    for (const id of Object.keys(kits)) post({ type: active ? 'close' : 'open', kit: id });
  };
}
for (const [id, name] of Object.entries(kits)) {
  const row = create('div', null, 'launch'),
    text = create('div');
  text.append(create('b', name), create('small'));
  row.append(create('span', name[0].toUpperCase()), text, create('button'));
  windows.set(id, row);
  $('#launchers').append(row);
  state(id, 'closed');
}
function catalog() {
  nav.replaceChildren();
  const groups = new Map();
  const q = search.value.toLowerCase().trim();
  for (const s of stories) {
    if (![s.id, s.tag, s.group, s.title, s.id.replaceAll('-', '')].some((name) => name.includes(q)))
      continue;
    if (!groups.has(s.group)) {
      const group = create('details');
      group.open = true;
      const title = create('summary', s.group);
      title.append(create('span'));
      group.append(title);
      groups.set(s.group, group);
      nav.append(group);
    }
    const group = groups.get(s.group),
      a = create('a', s.title);
    a.href = '#' + s.id;
    a.title = s.tag;
    a.dataset.id = s.id;
    if (generatedStories.includes(s.id)) a.dataset.port = '';
    if (story === s) a.setAttribute('aria-current', 'page');
    group.append(a);
    group.querySelector('span').textContent = group.childElementCount - 1;
  }
  if (!groups.size) nav.append(create('p', '没有匹配的组件', 'empty'));
}
search.oninput = catalog;
search.onkeydown = (e) => {
  if (e.key === 'Enter') nav.querySelector('a')?.click();
  if (e.key === 'Escape') {
    search.value = '';
    catalog();
    search.blur();
  }
};
window.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.matches('input,select,textarea')) {
    e.preventDefault();
    search.focus();
    search.select();
  }
});
function controls() {
  const panel = $('#controls');
  panel.replaceChildren();
  for (const key of Object.keys(story.props)) {
    if (key === 'visible' || (story.id === 'popup-surface' && key === 'modelValue')) continue;
    const value = props[key],
      type = typeof value,
      row = create('label', null, 'row');
    const choices = options[story.id + '.' + key] ?? (type === 'string' ? options[key] : null);
    const input = create(choices ? 'select' : type === 'object' ? 'textarea' : 'input');
    input.name = key;
    if (
      (story.id === 'button' && ['prefix', 'suffix'].includes(key)) ||
      (story.id === 'icon-button' && key === 'icon')
    ) {
      input.setAttribute('list', iconOptions.id);
    }
    if (choices) {
      for (const item of choices) input.append(new Option(item, item));
      input.value = value;
    } else if (type === 'boolean') {
      input.type = 'checkbox';
      input.checked = value;
    } else if (type === 'number') {
      input.type = 'number';
      input.step = 'any';
      input.value = value;
    } else input.value = type === 'object' ? JSON.stringify(value, null, 2) : (value ?? '');
    input.addEventListener(type === 'object' ? 'change' : 'input', () => {
      let next = input.value;
      if (type === 'boolean') next = input.checked;
      if (type === 'number') {
        if (!validControl(story, key, input.valueAsNumber)) {
          input.setCustomValidity('请输入有效的数值范围');
          row.setAttribute('aria-invalid', 'true');
          return;
        }
        row.removeAttribute('aria-invalid');
        input.setCustomValidity('');
        next = input.valueAsNumber;
      }
      if (type === 'object') {
        try {
          next = JSON.parse(next);
          if (!validControl(story, key, next)) throw Error();
        } catch {
          input.setCustomValidity('请核对 JSON 格式、必填字段和重复标识');
          row.setAttribute('aria-invalid', 'true');
          input.reportValidity();
          return;
        }
        row.removeAttribute('aria-invalid');
        input.setCustomValidity('');
      }
      updateProps(story.id, props, key, next);
      sync();
    });
    row.append(create('code', key), input);
    panel.append(row);
  }
  if (!panel.children.length) panel.append(create('p', '该组件没有可编辑参数。', 'empty'));
}
function select() {
  story = stories.find((s) => s.id === location.hash.slice(1)) || stories[0];
  document.title = story.title + ' · Rust Component Gallery';
  $('#group').textContent = story.group;
  $('h1').replaceChildren(story.title, create('span', story.id));
  $('#tag').textContent = story.tag;
  $('#reference').textContent = story.id === 'text' ? 'HTML 文本参考' : 'Web Components';
  $('#advance').hidden = ![
    'animated-number',
    'animated-timeline',
    'progress-ring',
    'liquid-progress',
    'skeleton-morph',
    'toast-stack',
    'morph-icon',
    'shared-layout',
    'activity-wave',
    'stream-text',
    'completion-burst',
    'status-beacon',
  ].includes(story.id);
  props = structuredClone(story.props);
  showImplementation();
  props.reducedMotion = motion.getAttribute('aria-pressed') === 'true';
  $('#clear').click();
  controls();
  sync(true);
  nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const link = nav.querySelector('[data-id="' + story.id + '"]');
  if (link) {
    link.setAttribute('aria-current', 'page');
    link.parentElement.open = true;
    if (innerWidth > 700) link.scrollIntoView({ block: 'nearest' });
    else nav.scrollTop += link.getBoundingClientRect().top - nav.getBoundingClientRect().top - 35;
  }
}
function displayTab(tab) {
  for (const b of document.querySelectorAll('[role=tab]')) {
    const active = b === tab;
    b.setAttribute('aria-selected', active);
    $('#' + b.dataset.tab).hidden = !active;
  }
  $('#clear').hidden = tab.dataset.tab !== 'events';
}
for (const b of document.querySelectorAll('[role=tab]')) b.onclick = () => displayTab(b);
$('#clear').onclick = () => {
  log.replaceChildren();
  $('#count').textContent = 0;
};
$('#reset').onclick = select;
$('#advance').onclick = () => {
  const n = (props.iteration = (props.iteration || 0) + 1);
  switch (story.id) {
    case 'animated-number':
      props.value = n % 2 ? 962.3 : 128.6;
      break;
    case 'animated-timeline':
      props.current = n % (props.steps.length + 1);
      break;
    case 'progress-ring':
      props.value = [42, 83, 100, 30][n % 4];
      props.failed = n % 4 === 3;
      break;
    case 'liquid-progress':
      props.value = [34, 75, 100, 0][n % 4];
      break;
    case 'skeleton-morph':
      props.loading = !props.loading;
      break;
    case 'morph-icon':
      props.shape = options['morph-icon.shape'][n % 5];
      break;
    case 'status-beacon':
      props.status = ['connecting', 'online', 'error', 'offline'][n % 4];
      break;
    case 'activity-wave':
      if (props.samples.length) props.samples.push(props.samples.shift());
      break;
    case 'stream-text':
      props.text += '\n已解析第 ' + n + ' 个文件';
      break;
    case 'shared-layout':
      if (props.items.length) props.items.unshift(props.items.pop());
      break;
    case 'toast-stack':
      props.items.unshift({ id: 'new' + n, message: '新任务 ' + n });
      break;
  }
  controls();
  sync();
};
function fromWeb(name, detail) {
  record('Web', name, detail);
  if (name === 'gt-close' && story.id === 'menu') {
    updateProps(story.id, props, 'open', false);
    controls();
    sync();
    return;
  }
  if (!detail) return;
  if (name === 'gt-toggle' && story.id === 'tree-node-item') {
    const expanded = new Set(props.expandedIds);
    if (expanded.has(detail.node.id)) expanded.delete(detail.node.id);
    else expanded.add(detail.node.id);
    props.expandedIds = [...expanded];
  } else if (
    ['gt-input', 'gt-change', 'gt-select', 'gt-open-change', 'gt-expanded-change'].includes(name)
  ) {
    if (detail.node) props.selectedId = detail.node.id;
    if ('value' in detail)
      updateProps(
        story.id,
        props,
        story.id === 'transfer-box' ? 'modelValue' : story.id === 'tree' ? 'expandedIds' : 'value',
        detail.value
      );
    for (const key of ['open', 'checked', 'expanded', 'indeterminate'])
      if (key in detail) updateProps(story.id, props, key, detail[key]);
  } else if (name === 'gt-dismiss') props.items = props.items.filter((i) => i.id !== detail.id);
  else if (name === 'gt-reorder')
    props.items = detail.order.map((id) => props.items.find((item) => item.id === id));
  else return;
  controls();
  sync(false, ['tree', 'tree-node-item', 'transfer-box'].includes(story.id));
}
window.addEventListener('message', ({ source, origin, data }) => {
  if (source !== canvas.contentWindow || origin !== location.origin) return;
  if (data.type === 'ready') showCanvas(true);
  if (data.type === 'web' && data.component === story.id) fromWeb(data.name, data.detail);
});
window.addEventListener('hashchange', select);
paintTheme();
updateMotion();
catalog();
select();
const events = new EventSource('/events');
events.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.type === 'session') {
    session = msg.session;
    comparisonAvailable = msg.comparison;
    sync();
    $('#connection').textContent =
      '首次打开会调用 Cargo 编译。' +
      (comparisonAvailable
        ? '三个窗口连接后，可在标有「生成」的示例中打开四端对照。'
        : '原生窗口跟随组件、参数和主题。');
  } else if (msg.type === 'status') {
    if (msg.state !== 'ready' || msg.revision === revision)
      state(msg.kit, msg.state, msg.message, msg.implementation);
  } else if (msg.type === 'event' && msg.revision === revision && msg.component === story.id) {
    record(kits[msg.kit], msg.name, msg.detail);
    log.firstElementChild.title = titleFor(msg.implementation);
    if (JSON.stringify(props) !== JSON.stringify(msg.props)) {
      props = msg.props;
      controls();
      showCanvas();
      $('#source').textContent = JSON.stringify(storyData(), null, 2);
    }
  }
};
events.onerror = () => {
  session = null;
  for (const id of windows.keys()) state(id, 'closed');
  $('#connection').textContent = '本机服务连接中断，正在重连…';
};
window.addEventListener('pagehide', () => events.close());
