import type {
  MotionStatus,
  MotionSettings,
  RemoteData,
  RemoteNode,
  RemoteOperation,
  RemoteEvent,
} from '@guyantools/plugin-sdk';
import { defaults, samples, timeline, stages, points, positions, clamp } from './timeline';

type Props = Record<string, RemoteData>;
export const canvas = 2;
const actions: Record<number, string> = {
  10: 'save',
  11: 'preview',
  12: 'replay',
  13: 'toggle',
  14: 'compare',
  15: 'fullscreen',
  16: 'importFile',
  17: 'selectFrame',
  18: 'cancel',
};
const exports = ['video', 'image', 'html'];
const clock = (seconds: number) => '00:' + seconds.toFixed(1).padStart(4, '0');
const status: MotionStatus = {
  name: '',
  width: 0,
  height: 0,
  start: 0,
  sourceDuration: 0,
  strokes: 0,
  sample: '',
  type: '',
  anchor: '',
  busy: '正在读取作品',
  message: '',
  time: 0,
  playing: false,
  dirty: false,
};
export class Studio {
  settings = { ...defaults };
  status = { ...status };
  showExports = false;
  showKeys = false;
  calls: RemoteOperation[] = [];
  private invoke(name: string, args?: RemoteData) {
    if (name === 'seek')
      this.calls = this.calls.filter((c) => c.op !== 'invoke' || c.name !== 'seek');
    if (this.calls.length < 12)
      this.calls.push({
        op: 'invoke',
        nodeId: canvas,
        name,
        ...(args === undefined ? {} : { args }),
      });
  }
  handle(e: RemoteEvent) {
    const { nodeId: id, value } = e;
    if (id !== e.bindingId) return;
    if (id === canvas && e.name === 'gt-change') {
      const { settings, ...next } = e.detail as MotionStatus;
      if (settings) this.settings = { ...settings };
      this.status = next;
      return;
    }
    if (id === 19) {
      this.showKeys = !this.showKeys;
      this.showExports = false;
      return;
    }
    if (id === 20) {
      this.showExports = !this.showExports;
      this.showKeys = false;
      return;
    }
    this.showKeys = this.showExports = false;
    if (id === 18) {
      this.invoke('cancel');
      return;
    }
    if (this.status.busy) return;
    if (actions[id]) {
      this.invoke(actions[id]);
      return;
    }
    if (id === 21 || id === 22) {
      this.invoke('select', samples[id - 21].id);
      return;
    }
    if (id >= 23 && id < 26) {
      this.invoke('exportFile', exports[id - 23]);
      return;
    }
    const s = this.settings;
    if (id === 26 && typeof value === 'number') {
      this.invoke('seek', clamp(value / 1000) * s.duration);
      return;
    }
    if (id === 27) {
      const t = (this.status.time * 6.5) / s.duration;
      this.invoke('seek', ((points.find((p) => p > t + 0.04) ?? points[0]) * s.duration) / 6.5);
      return;
    }
    if (id >= 30 && id < 34) {
      this.invoke('seek', (points[id - 30] * s.duration) / 6.5);
      return;
    }
    if (id === 34) {
      const { detail, thickness, duration, zoom } = defaults;
      this.settings = { ...s, detail, thickness, duration, zoom };
      this.invoke('seek', timeline.hold * duration);
    }
    if (id === 35 && typeof value === 'number')
      this.settings = { ...s, detail: Math.round(clamp(value / 100) * 100) };
    if (id === 36 && typeof value === 'number')
      this.settings = { ...s, thickness: Math.max(0.3, Math.min(2.5, value)) };
    if (id === 37 && typeof value === 'number')
      this.settings = { ...s, duration: Math.max(2, Math.min(12, value)) };
    if (id === 38) this.settings = { ...s, zoom: !s.zoom };
    if (id === 39) this.settings = { ...s, showTitle: !s.showTitle };
    if (id === 40 && typeof value === 'string') this.settings = { ...s, title: value.slice(0, 28) };
    if (id === 41 && typeof value === 'string')
      this.settings = { ...s, subtitle: value.slice(0, 60) };
    if (id === 42) this.settings = { ...s, position: 'auto' };
    if (id >= 43 && id < 52) this.settings = { ...s, position: positions[id - 43][0] };
  }

  // Always build the same structure and stable ids. A settings patch must retain
  // the decoded media, the user's text selection and the active slider gesture.
  view(): RemoteNode {
    const s = this.settings,
      p = this.status;
    const busy = !!p.busy,
      locked = busy || !p.width;
    const t = (p.time / s.duration) * 6.5;
    const stage = t < 0.76 ? 0 : t < 1.9 ? 1 : t < 6.1 ? 2 : 3;
    const anchor =
      positions.find(([key]) => key === (s.position === 'auto' ? p.anchor : s.position))?.[1] ?? '';
    let next = 100;
    const el = (
      tag: string,
      cls: string,
      content: RemoteNode[] | string,
      props: Props = {}
    ): RemoteNode => ({
      id: next++,
      tag,
      props: { class: cls, ...props },
      ...(typeof content === 'string' ? { text: content } : { children: content }),
    });
    const row = (cls: string, ...items: RemoteNode[]) => el('div', cls, items);
    const text = (content: string, cls = '') => el('span', cls, content);
    const icon = (d: string, solid = false): RemoteNode => ({
      id: next++,
      tag: 'svg',
      props: {
        viewBox: '0 0 24 24',
        width: 19,
        height: 19,
        'aria-hidden': 'true',
        fill: solid ? 'currentColor' : 'none',
        stroke: 'currentColor',
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      },
      children: [{ id: next++, tag: 'path', props: { d } }],
    });
    const button = (
      id: number,
      label: string | RemoteNode[],
      cls = '',
      props: Props = {}
    ): RemoteNode => ({
      id,
      tag: 'button',
      props: {
        class: cls,
        disabled: locked,
        ...props,
        ...([10, 11, 15, 16, 23, 24, 25].includes(id)
          ? { 'data-motion-action': actions[id] ?? 'exportFile:' + exports[id - 23] }
          : {}),
      },
      events: { click: id },
      ...(typeof label === 'string' ? { text: label } : { children: label }),
    });
    const range = (
      id: number,
      label: string,
      min: number,
      max: number,
      step: number,
      value: number
    ): RemoteNode => ({
      id,
      tag: 'gt-slider',
      props: { 'aria-label': label, disabled: locked, min, max, step, value },
      events: { input: id },
    });
    const slider = (
      id: number,
      label: string,
      min: number,
      max: number,
      step: number,
      value: number,
      unit: string
    ) =>
      row(
        'slider',
        row('line', text(label), text(value.toFixed(step === 1 ? 0 : 1) + unit, 'digits')),
        range(id, label, min, max, step, value)
      );
    const field = (id: number, value: string, placeholder: string, limit: number): RemoteNode => ({
      id,
      tag: 'input',
      props: {
        type: 'text',
        'aria-label': placeholder,
        placeholder,
        maxlength: limit,
        value,
        disabled: locked || !s.showTitle,
      },
      events: { input: id },
    });
    const toggle = (id: number, label: string, checked: boolean) =>
      button(id, [text(label), text('', 'switch')], 'switch-row', {
        role: 'switch',
        'aria-checked': String(checked),
      });
    const sourceCards = samples.map((item, i) =>
      button(
        21 + i,
        [
          {
            tag: 'img',
            id: next++,
            props: { alt: '', src: 'asset:dist/assets/' + item.id + '.webp' },
          },
          row('caption', text(item.name), text(item.type === 'video' ? '动态' : '静态', 'kind')),
        ],
        'sample',
        { 'aria-label': item.name, 'aria-pressed': String(p.sample === item.id), disabled: busy }
      )
    );
    const stageButtons = stages.map((label, i) =>
      button(30 + i, [text('0' + (i + 1), 'index'), text(label)], 'phase', {
        'aria-pressed': String(stage === i),
        'aria-label': label,
      })
    );
    const positionsView = positions.map(([name, label], i) =>
      button(43 + i, '', 'point', {
        'aria-label': '标题位置 · ' + label,
        title: label,
        'aria-pressed': String(s.position === name),
        disabled: locked || !s.showTitle,
      })
    );
    const node: RemoteNode = {
      id: canvas,
      tag: 'gt-motion-canvas',
      props: { tabindex: 0, 'aria-label': '动画预览', samples, timeline, settings: s },
      events: { 'gt-change': canvas },
    };
    const media = p.width ? p.width + ' × ' + p.height + '   ·   ' + p.strokes + ' 条线稿' : '';
    const info = p.busy || p.message || (p.dirty ? '未保存' : '');
    return {
      id: 1,
      tag: 'main',
      props: { class: 'studio', lang: 'zh-CN' },
      children: [
        el('header', 'top', [
          row('brand', text('映线', 'wordmark'), text('启动动画', 'product')),
          el('span', 'notice', info, { role: 'status', 'aria-live': 'polite', title: info }),
          button(18, '取消', 'quiet', {
            hidden: !busy || p.busy === '正在保存作品' || p.busy === '选择保存位置',
            disabled: false,
          }),
          button(19, '快捷键', 'quiet keys', {
            disabled: false,
            'aria-expanded': String(this.showKeys),
          }),
          button(11, '启动预览', 'secondary'),
          button(20, '导出  ⌄', 'secondary', { 'aria-expanded': String(this.showExports) }),
          button(10, '保存并应用', 'primary'),
          el(
            'div',
            'menu',
            [
              button(23, '无声视频  ·  MP4 / WebM'),
              button(24, '当前画面  ·  PNG'),
              button(25, '离线播放  ·  HTML'),
            ],
            { hidden: !this.showExports }
          ),
          el(
            'div',
            'menu shortcuts',
            [
              text('空格     播放 / 暂停'),
              text('←  →    逐帧查看'),
              text('R         从头播放'),
              text('按住 O  查看原画'),
              text('F          全屏'),
              text('Esc      退出预览或取消'),
            ],
            { hidden: !this.showKeys }
          ),
        ]),
        row(
          'body',
          el('section', 'monitor', [
            row('line readout', text(p.name || '预览画布', 'filename'), text(media, 'digits')),
            node,
            row(
              'transport',
              row(
                'clock',
                text(clock(p.time), 'digits'),
                text(' / ' + clock(s.duration), 'muted digits')
              ),
              row(
                'playback',
                button(12, [icon('M3 11a9 9 0 1 1 2 7M3 4v7h7')], 'tool', {
                  title: '从头播放 (R)',
                  'aria-label': '从头播放',
                }),
                button(
                  13,
                  [icon(p.playing ? 'M6 5h4v14H6z M14 5h4v14h-4z' : 'M7 4l13 8-13 8z', true)],
                  'play',
                  { 'aria-label': p.playing ? '暂停' : '播放', title: '播放 / 暂停 (空格)' }
                ),
                button(27, [icon('M5 5l10 7-10 7z M19 5v14')], 'tool', {
                  title: '下一阶段',
                  'aria-label': '下一阶段',
                })
              ),
              row(
                'utilities',
                button(14, '原画', 'quiet', { title: '切换原画，按住 O 临时查看' }),
                button(15, '全屏', 'quiet', { title: '全屏 (F)' })
              )
            ),
            row('scrub', range(26, '播放进度', 0, 1000, 1, Math.round(clamp(t / 6.5) * 1000))),
            row('phases', ...stageButtons),
          ]),
          el('aside', 'panel', [
            el('section', 'block', [
              row(
                'line',
                el('h2', '', '画面素材'),
                button(17, '选取起始帧', 'quiet', { disabled: locked || p.type !== 'video' })
              ),
              row('sources', ...sourceCards),
              button(16, '＋  导入图片或视频', 'import', {
                disabled: busy,
                title: '也可以将文件拖入画布，或粘贴图片',
              }),
              text(
                p.type === 'video'
                  ? '起始帧  ' +
                      p.start.toFixed(2) +
                      ' s   /   ' +
                      p.sourceDuration.toFixed(2) +
                      ' s'
                  : '支持拖入文件或粘贴图片',
                'help'
              ),
            ]),
            el('section', 'block', [
              row('line', el('h2', '', '动画参数'), button(34, '重置', 'quiet')),
              slider(35, '线稿细节', 0, 100, 1, s.detail, '%'),
              slider(36, '线条粗细', 0.3, 2.5, 0.1, s.thickness, '×'),
              slider(37, '开场时长', 2, 12, 0.5, s.duration, ' s'),
              toggle(38, '镜头缓推', s.zoom),
            ]),
            el('section', 'block title', [
              toggle(39, '显示标题', s.showTitle),
              el(
                'div',
                'fields',
                [
                  field(40, s.title, '应用名称', 28),
                  field(41, s.subtitle, '副标题（选填）', 60),
                  row(
                    'line placement',
                    row(
                      'position',
                      text('标题位置' + (anchor ? ' · ' + anchor : '')),
                      button(42, '自动避让', 'auto', {
                        'aria-pressed': String(s.position === 'auto'),
                      })
                    ),
                    row('points', ...positionsView)
                  ),
                ],
                { hidden: !s.showTitle }
              ),
            ]),
          ])
        ),
      ],
    };
  }
}

// All properties and text nodes have stable names. Unchanged tracks and media
// descriptors are shared references, so the 8 Hz clock only sends tiny patches.
export function changes(previous: RemoteNode, node: RemoteNode, ops: RemoteOperation[]) {
  if (node.text !== previous.text)
    ops.push({ op: 'setText', nodeId: node.id, value: node.text ?? '' });
  for (const [name, value] of Object.entries(node.props ?? {})) {
    if (value !== previous.props?.[name])
      ops.push({ op: 'setProperty', nodeId: node.id, name, value });
  }
  node.children?.forEach((child, i) => changes(previous.children![i], child, ops));
}
