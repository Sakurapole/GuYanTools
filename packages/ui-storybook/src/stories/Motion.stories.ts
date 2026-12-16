import type { Meta, StoryObj } from '@storybook/web-components-vite';
import { renderElement, type StoryElement } from './helpers';
import './Motion.css';

export default { title: 'Motion / 动态交互', parameters: { layout: 'fullscreen' } } satisfies Meta;
type Story = StoryObj;
const tools = [
  { id: 'file', label: '文件', icon: '▤' },
  { id: 'sync', label: '同步', icon: '↻' },
  { id: 'search', label: '搜索', icon: '⌕' },
  { id: 'add', label: '新建', icon: '+' },
  { id: 'star', label: '收藏', icon: '☆' },
];
const messages = [
  { id: '1', message: '已归档 12 份文档', undoLabel: '撤销' },
  { id: '2', message: '工作区已同步' },
  { id: '3', message: '已连接到本地服务' },
];
const wave = (phase: number) =>
  Array.from(
    { length: 48 },
    (_, i) => 0.1 + Math.abs(Math.sin(i * 0.4 + phase) * Math.cos(i * 0.16 - phase)) * 0.9
  );
const shapes = ['play', 'pause', 'check', 'close', 'plus'];
const tabs = [
  { label: '终端', value: 'term' },
  { label: '文件传输', value: 'files' },
  { label: '插件', value: 'tools' },
];
function action(label: string, fn: () => void) {
  const b = renderElement('gt-button', { size: 'sm' }, label);
  b.addEventListener('gt-click', fn);
  return b;
}
function sample(el: StoryElement, label: string, advance?: (n: number) => void) {
  const section = document.createElement('section');
  section.className = 'motion-demo';
  const heading = document.createElement('h2');
  heading.textContent = label;
  const stage = document.createElement('div');
  stage.className = 'motion-stage';
  stage.append(el);
  const status = document.createElement('output');
  let n = 0;
  section.append(heading, stage);
  if (advance) section.append(action('切换状态', () => advance(++n)));
  for (const name of [
    'gt-change',
    'gt-activate',
    'gt-reorder',
    'gt-confirm',
    'gt-dismiss',
    'gt-expanded-change',
    'gt-close',
  ])
    el.addEventListener(name, (e) => {
      status.textContent = `${name}  ${JSON.stringify((e as CustomEvent).detail ?? '')}`;
    });
  section.append(status);
  return section;
}
export const Playground: Story = {
  name: '动效实验台',
  render: () => {
    const lab = document.createElement('main');
    lab.className = 'motion-lab';
    lab.innerHTML = `<header><div><small>GUYAN / MOTION</small><h1>动效实验台</h1></div><nav></nav></header><div class="motion-controls"><label>时长系数 <input type="range" min="0.5" max="4" step="0.25" value="1"><output>1×</output></label><label>候选曲线 <select><option value="">各自默认</option><option>linear</option><option>ease-out</option><option>cubic-bezier(.2,.8,.2,1)</option></select></label><label><input type="checkbox"> 减少动效</label></div><div class="motion-grid"></div><p>从左到右比较开关行程、按下反馈和标签指示器。点击每组控件可单独试用。主题在 Storybook 顶栏切换。</p>`;
    const range = lab.querySelector('input')!,
      reduce = lab.querySelectorAll('input')[1],
      select = lab.querySelector('select')!;
    const variants = [
      ['原始曲线', 140, 'ease'],
      ['精密克制', 140, 'cubic-bezier(.2,.8,.2,1)'],
      ['自然物理', 180, 'cubic-bezier(.25,1.12,.42,1)'],
      ['表现型', 260, 'cubic-bezier(.34,1.56,.64,1)'],
    ] as const;
    const examples = variants.map(([name, ms, curve], i) => {
      const col = document.createElement('section');
      col.innerHTML = `<small>0${i + 1}</small><h2>${name}</h2><code></code>`;
      const toggle = renderElement('gt-switch', { 'aria-label': name });
      const row = renderElement('gt-tabs', { items: tabs, value: 'term', size: 'sm' });
      const button = renderElement('gt-button', { variant: 'primary' }, '切换面板');
      const swap = () => {
        toggle.checked = !toggle.checked;
        row.value = row.value === 'term' ? 'files' : 'term';
      };
      button.addEventListener('gt-click', swap);
      col.append(toggle, row, button);
      lab.querySelector('.motion-grid')!.append(col);
      return {
        swap,
        apply() {
          const time = reduce.checked ? 0 : ms * Number(range.value);
          const easing = select.value || curve;
          col.querySelector('code')!.textContent = `${time} ms · ${easing}`;
          for (const el of [row, toggle, button]) {
            for (const key of ['normal', 'press', 'fast'])
              el.style.setProperty('--gt-motion-' + key, time + 'ms');
            for (const key of ['settle', 'ease'])
              el.style.setProperty('--gt-motion-' + key, easing);
            el.toggleAttribute('data-still', reduce.checked);
          }
          col.toggleAttribute('data-original', i === 0);
        },
      };
    });
    const update = () => {
      lab.querySelector('output')!.textContent = range.value + '×';
      examples.forEach((ex) => ex.apply());
    };
    lab.oninput = update;
    update();
    let generation = 0;
    const repeat = async (n: number) => {
      const current = ++generation;
      for (let i = 0; i < n && current === generation && lab.isConnected; i++) {
        examples.forEach((ex) => ex.swap());
        if (i < n - 1) await new Promise((r) => setTimeout(r, 65));
      }
    };
    lab.querySelector('nav')!.append(
      action('同步播放', () => repeat(1)),
      action('中途反向', () => repeat(2)),
      action('连续 7 次', () => repeat(7)),
      action('慢放', () => {
        range.value = range.value === '1' ? '3' : '1';
        update();
        repeat(1);
      })
    );
    return lab;
  },
};
export const MorphIcon: Story = {
  args: { shape: 'play' },
  render: (args) => {
    const el = renderElement('gt-morph-icon', args);
    el.style.setProperty('--gt-morph-icon-size', '48px');
    return sample(el, '状态图标', (n) => (el.shape = shapes[n % 5]));
  },
};
export const AnimatedNumber: Story = {
  args: { value: 128.6, precision: 1, suffix: ' MB/s' },
  render: (args) => {
    const el = renderElement('gt-animated-number', args);
    return sample(el, '实时传输速度', (n) => (el.value = n % 2 ? 962.3 : 128.6));
  },
};
export const SharedLayout: Story = {
  render: () => {
    const el = renderElement(
      'gt-shared-layout',
      {},
      '<b data-key="A">SSH</b><b data-key="B">FTP</b><b data-key="C">Todo</b>'
    );
    return sample(el, '工作区重排', async () => {
      await (el.capture as () => Promise<void>)();
      el.prepend(el.lastElementChild!);
      await (el.play as () => Promise<void>)();
    });
  },
};
export const MagneticDock: Story = {
  args: { items: tools },
  render: (args) => sample(renderElement('gt-magnetic-dock', args), '靠近快捷工具或按 Tab'),
};
export const Spotlight: Story = {
  render: () =>
    sample(
      renderElement(
        'gt-spotlight',
        {},
        '<div class="motion-surface">工作区 · 本地 <gt-button>打开</gt-button></div>'
      ),
      '移动指针或聚焦操作'
    ),
};
export const CommandPalette: Story = {
  args: { items: tools },
  render: (args) => sample(renderElement('gt-command-palette', args), '查找命令 · ↑ ↓ Enter'),
};
export const ProgressRing: Story = {
  args: { value: 42, failed: false },
  render: (args) => {
    const el = renderElement('gt-progress-ring', args);
    return sample(el, '同步进度', (n) => {
      el.value = [42, 83, 100, 30][n % 4];
      el.failed = n % 4 === 3;
    });
  },
};
export const LiquidProgress: Story = {
  args: { value: 34 },
  render: (args) => {
    const el = renderElement('gt-liquid-progress', args);
    return sample(el, '存储用量', (n) => (el.value = [34, 75, 100, 0][n % 4]));
  },
};
export const ActivityWave: Story = {
  args: { samples: wave(0) },
  render: (args) => {
    const el = renderElement('gt-activity-wave', args);
    return sample(el, '采样波形', (n) => (el.samples = wave(n)));
  },
};
export const StreamText: Story = {
  args: { text: '正在读取本地文件…', streaming: true },
  render: (args) => {
    const el = renderElement('gt-stream-text', args);
    return sample(el, '追加输出 · 上滚暂停跟随', (n) => (el.text += `\n已解析第 ${n} 个文件`));
  },
};
export const SkeletonMorph: Story = {
  args: { loading: true, lines: 3 },
  render: (args) => {
    const el = renderElement(
      'gt-skeleton-morph',
      args,
      '<b>知识库已同步</b><p>已更新 24 份本地文档</p>'
    );
    return sample(el, '占位与内容', () => (el.loading = !el.loading));
  },
};
export const ReorderList: Story = {
  args: { items: tools },
  render: (args) => sample(renderElement('gt-reorder-list', args), '拖动行，或聚焦手柄按 ↑ ↓'),
};
export const ExpandableCard: Story = {
  args: { heading: '本地工作区', expanded: false },
  render: (args) =>
    sample(
      renderElement('gt-expandable-card', args, '已同步 24 份文档，有 3 个待办。'),
      '展开工作区摘要'
    ),
};
export const RadialMenu: Story = {
  args: { items: tools },
  render: (args) =>
    sample(renderElement('gt-radial-menu', args), '打开工具组 · 方向键选择，Esc 收起'),
};
export const ToastStack: Story = {
  args: { items: messages },
  render: (args) => {
    const el = renderElement('gt-toast-stack', args);
    return sample(
      el,
      '展开、关闭或撤销',
      (n) =>
        (el.items = [{ id: 'new' + n, message: `新任务 ${n}` }, ...(el.items as typeof messages)])
    );
  },
};
export const ActionConfirm: Story = {
  args: { holdMs: 900, label: '长按归档' },
  render: (args) =>
    sample(renderElement('gt-action-confirm', args), '按住鼠标或空格 · 提前释放取消'),
};
export const AnimatedTimeline: Story = {
  args: { steps: ['扫描文件', '计算差异', '传输', '校验'], current: 0, failed: false },
  render: (args) => {
    const el = renderElement('gt-animated-timeline', args);
    return sample(el, '任务阶段', (n) => (el.current = n % 5));
  },
};
export const CompareSlider: Story = {
  args: { value: 50 },
  render: (args) => {
    const landscape = `<svg viewBox="0 0 320 180" aria-hidden="true"><rect width="320" height="180" fill="#8cd9fe"/><circle cx="232" cy="59" r="31" fill="#fff1ce"/><path fill="#318299" d="M0 146L65 50L155 135L210 90L320 162V180H0Z"/><path fill="#134357" d="M0 95L81 134L136 80L257 149L320 112V180H0Z"/></svg>`;
    return sample(
      renderElement(
        'gt-compare-slider',
        args,
        `<div slot="before" style="filter:grayscale(1)">${landscape}</div><div slot="after">${landscape}</div>`
      ),
      '拖动对比 · 黑白与原色'
    );
  },
};
export const StatusBeacon: Story = {
  args: { status: 'connecting' },
  render: (args) => {
    const el = renderElement('gt-status-beacon', args);
    return sample(
      el,
      '连接状态',
      (n) => (el.status = ['connecting', 'online', 'error', 'offline'][n % 4])
    );
  },
};
export const CompletionBurst: Story = {
  args: { count: 16 },
  render: (args) => {
    const el = renderElement(
      'gt-completion-burst',
      args,
      '<gt-button variant="primary">完成任务</gt-button>'
    );
    el.addEventListener('gt-click', () => (el.celebrate as () => Promise<void>)());
    return sample(el, '点击完成任务');
  },
};
