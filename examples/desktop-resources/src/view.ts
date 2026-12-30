import type {
  PluginSystemResourceUsage as Usage,
  RemoteNode,
  RemoteOperation,
} from '@guyantools/plugin-sdk';

export const css = `
  .usage {
    box-sizing: border-box; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 20px; padding: 4px 3px; font: inherit; color: inherit; font-variant-numeric: tabular-nums;
  }
  .metric { min-width: 0; display: grid; align-content: start; }
  .metric strong { font-size: 28px; line-height: 1.35; font-weight: 620; }
  .metric span, .usage small { font-size: 12px; opacity: .8; }
  .chart { display: flex; align-items: end; height: 38px; gap: 2px; margin-top: 7px; }
  .chart i { min-width: 1px; flex: 1; border-radius: 2px; min-height: 2px; background: var(--gt-color-primary); }
  .memory i { background: color-mix(in srgb, var(--gt-color-primary-action) 72%, var(--gt-color-text)); }
  .usage small { grid-column: 1 / -1; line-height: 18px; }
`;

const slots = 24;
const metrics = [
  { id: 10, key: 'cpuPercent', label: 'CPU', kind: 'cpu' },
  { id: 50, key: 'memoryPercent', label: '内存', kind: 'memory' },
] as const;

function bar(value?: number | null) {
  return value == null ? 'height:0;opacity:.2' : 'height:' + value + '%';
}

function format(value?: number | null) {
  return value == null ? '—' : value + '%';
}

export function display(history: Usage[], failure: string) {
  const last = history[history.length - 1];
  const caption =
    failure ||
    (!last
      ? '正在采样…'
      : last.cpuPercent === null && last.memoryPercent === null
        ? '暂时无法读取系统用量'
        : last.cpuPercent === null
          ? '等待下一次 CPU 采样'
          : last.memoryPercent === null
            ? '暂时无法读取内存用量'
            : '最近 ' + history.length + ' 次采样');
  return {
    caption,
    metrics: metrics.map(({ id, key, label, kind }) => ({
      id,
      label,
      kind,
      value: format(last?.[key]),
      bars: Array.from({ length: slots }, (_, index) =>
        bar(history[history.length - slots + index]?.[key])
      ),
    })),
  };
}
type Display = ReturnType<typeof display>;

export function tree(data: Display): RemoteNode {
  return {
    id: 1,
    tag: 'section',
    props: { class: 'usage' },
    children: [
      ...data.metrics.map(({ id, label, kind, value, bars }) => ({
        id,
        tag: 'div',
        props: { class: 'metric ' + kind },
        children: [
          { id: id + 1, tag: 'span', text: label },
          { id: id + 2, tag: 'strong', text: value },
          {
            id: id + 3,
            tag: 'div',
            props: { class: 'chart', 'aria-hidden': 'true' },
            children: bars.map((style, i) => ({ id: id + 4 + i, tag: 'i', props: { style } })),
          },
        ],
      })),
      { id: 2, tag: 'small', text: data.caption },
    ],
  };
}

export function diff(before: Display, after: Display) {
  const ops: RemoteOperation[] = [];
  if (before.caption !== after.caption)
    ops.push({ op: 'setText', nodeId: 2, value: after.caption });
  after.metrics.forEach(({ id, value, bars }, index) => {
    const old = before.metrics[index];
    if (old.value !== value) ops.push({ op: 'setText', nodeId: id + 2, value });
    bars.forEach((style, i) => {
      if (old.bars[i] !== style)
        ops.push({ op: 'setProperty', nodeId: id + 4 + i, name: 'style', value: style });
    });
  });
  return ops;
}
export const historyLimit = slots;
