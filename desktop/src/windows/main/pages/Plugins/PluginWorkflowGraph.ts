import type {
  WorkflowDefinition,
  WorkflowNode,
  WorkflowRun,
  WorkflowBinding,
  WorkflowValue,
  WorkflowType,
} from '@/contracts/plugin_workflow';
export interface Point {
  x: number;
  y: number;
}
export interface Link {
  from: string;
  to: string;
  label?: string;
}
export interface GraphCard {
  id: string;
  title: string;
  detail: string;
  category: string;
  icon: 'trigger' | 'condition' | 'action' | 'variable' | 'output';
  status?: string;
  position?: Point;
}
export const cardWidth = 184;
export const cardHeight = 86;
export function snap(point: Point): Point {
  const axis = (n: number) => Math.max(24, Math.min(32000, Math.round(n / 8) * 8));
  return { x: axis(point.x), y: axis(point.y) };
}

export function connectionError(links: Link[], from: string, to: string) {
  if (from === to) return '不能连接到节点自身';
  if (links.some((edge) => edge.from === from && edge.to === to)) return '这两个节点已连接';
  const pending = [to];
  const seen = new Set<string>();
  while (pending.length) {
    const current = pending.pop()!;
    if (current === from) return '连接会形成循环';
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of links) if (edge.from === current) pending.push(edge.to);
  }
  return '';
}

/** Topological columns keep joins after their longest input branch. */
export function arrange(ids: string[], links: Link[]) {
  const pending = new Set(ids);
  const columns = new Map<string, number>();
  while (pending.size) {
    const previous = pending.size;
    for (const id of pending) {
      const parents = links.filter((e) => e.to === id).map((e) => e.from);
      if (parents.some((p) => pending.has(p))) continue;
      columns.set(id, Math.max(0, ...parents.map((p) => (columns.get(p) ?? -1) + 1)));
      pending.delete(id);
    }
    if (pending.size === previous) break;
  }
  const rows = new Map<number, number>();
  return new Map(
    ids.map((id) => {
      const column = columns.get(id) ?? 0;
      const row = rows.get(column) ?? 0;
      rows.set(column, row + 1);
      return [id, { x: 32 + column * 256, y: 48 + row * 136 }];
    })
  );
}

export function wire(start: Point, end: Point) {
  const midY = start.y + cardHeight / 2;
  if (start.x === end.x && end.y > start.y)
    return 'M' + (start.x + cardWidth / 2) + ' ' + (start.y + cardHeight) + ' V' + (end.y - 5);
  if (start.y === end.y && end.x < start.x)
    return 'M' + start.x + ' ' + midY + ' H' + (end.x + cardWidth + 14);
  const x = start.x + cardWidth,
    y = start.y + cardHeight / 2;
  const right = end.x - 5,
    bottom = end.y + cardHeight / 2;
  const bend = Math.max(34, Math.abs(right - x) * 0.46);
  return (
    'M' +
    x +
    ' ' +
    y +
    ' C' +
    (x + bend) +
    ' ' +
    y +
    ' ' +
    (right - bend) +
    ' ' +
    bottom +
    ' ' +
    right +
    ' ' +
    bottom
  );
}

export const startId = '@trigger',
  endId = '@outputs';
export const types: Record<WorkflowNode['type'], string> = {
  map: '变量映射',
  condition: '条件判断',
  command: '插件命令',
  capability: '插件能力',
};
export const statusNames = {
  running: '运行中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
  'timed-out': '已超时',
  partial: '部分完成',
  skipped: '已跳过',
};
export function dependencies(nodes: WorkflowNode[]): Link[] {
  return nodes.flatMap((n) => {
    const ids = new Set(n.dependsOn);
    for (const binding of nodeBindings(n))
      if (binding.ref.startsWith('nodes.')) ids.add(binding.ref.split('.')[1]);
    return Array.from(ids)
      .filter((from) => nodes.some((x) => x.id === from))
      .map((from) => ({ from, to: n.id }));
  });
}
export function graph(def: WorkflowDefinition, run?: WorkflowRun) {
  const links = dependencies(def.nodes);
  for (const n of def.nodes) {
    if (!links.some((e) => e.to === n.id)) links.push({ from: startId, to: n.id });
    if (!links.some((e) => e.from === n.id)) links.push({ from: n.id, to: endId });
  }
  const cards: GraphCard[] = [
    {
      id: startId,
      title: def.trigger.type === 'manual' ? '手动触发' : def.trigger.event,
      category: '触发器',
      detail: (def.inputs?.length ?? 0) + ' 个输入',
      icon: 'trigger',
    },
  ];
  for (const node of def.nodes) {
    const status = run?.nodes.find((r) => r.nodeId === node.id)?.status;
    cards.push({
      id: node.id,
      category: types[node.type],
      title: node.title || node.commandId || node.operation || node.id,
      detail: node.pluginId || node.id,
      icon: node.type === 'map' ? 'variable' : node.type === 'condition' ? 'condition' : 'action',
      status: status && statusNames[status],
      position: node.position,
    });
  }
  if (def.nodes.length)
    cards.push({
      id: endId,
      category: '输出',
      title: '返回结果',
      detail: Object.keys(def.outputs ?? {}).length + ' 个字段',
      icon: 'output',
    });
  const layout = arrange(
    cards.map((c) => c.id),
    links
  );
  const linear =
    cards.length > 3 &&
    cards.every(
      (card) =>
        links.filter((l) => l.from === card.id).length <= 1 &&
        links.filter((l) => l.to === card.id).length <= 1
    );
  if (linear) {
    for (const [id, point] of layout) {
      const index = (point.x - 32) / 256;
      const row = Math.floor(index / 3);
      layout.set(id, {
        x: 32 + 256 * (row % 2 === 0 ? index % 3 : 2 - (index % 3)),
        y: 48 + row * 152,
      });
    }
  }
  const positions = new Map(cards.map((c) => [c.id, snap(c.position ?? layout.get(c.id)!)]));
  if (
    positions.has(endId) &&
    def.nodes.some((n) => n.position && n.position.x !== layout.get(n.id)?.x)
  )
    positions.set(endId, {
      x: Math.max(...def.nodes.map((n) => positions.get(n.id)!.x)) + 256,
      y: 48,
    });
  return { cards, links, positions, layout };
}

export function newWorkflow(): WorkflowDefinition {
  return {
    id: 'flow_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12),
    version: 1,
    name: '未命名工作流',
    enabled: false,
    trigger: { type: 'manual' },
    inputs: [],
    nodes: [],
    outputs: {},
  };
}
export function createNode(
  def: WorkflowDefinition,
  type: WorkflowNode['type'],
  parent: string
): WorkflowNode {
  let i = def.nodes.length + 1;
  while (def.nodes.some((n) => n.id === 'step' + i)) i++;
  const id = 'step' + i;
  const prev = def.nodes.find((n) => n.id === parent);
  const node: WorkflowNode = {
    id,
    type,
    title: types[type] + ' ' + i,
    dependsOn: prev ? [prev.id] : [],
  };
  if (type === 'condition')
    node.when = { op: 'exists', left: { ref: prev ? 'nodes.' + prev.id : 'input.value' } };
  if (type === 'map') node.inputs = { value: prev ? { ref: 'nodes.' + prev.id } : { value: '' } };
  const { positions } = graph(def);
  const base = positions.get(prev?.id ?? startId)!;
  const next = { x: base.x + 256, y: base.y };
  const occupied = def.nodes.map((n) => positions.get(n.id)!);
  while (
    occupied.some(
      (p) => Math.abs(p.x - next.x) < cardWidth + 16 && Math.abs(p.y - next.y) < cardHeight + 12
    )
  )
    next.y += 136;
  if (def.nodes.some((n) => n.position)) node.position = snap(next);
  return node;
}

export function nodeBindings(node: WorkflowNode) {
  const bindings = [
    ...Object.values(node.inputs ?? {}),
    node.when?.left,
    node.when?.right,
    node.write?.target,
  ];
  return bindings.filter((b): b is Extract<WorkflowBinding, { ref: string }> => !!b && 'ref' in b);
}
export function references(def: WorkflowDefinition, except?: string) {
  const paths =
    def.trigger.type === 'event'
      ? ['event.data', 'event.id', 'event.name', 'event.timestamp', 'event.pluginId']
      : [];
  if (except !== startId) {
    for (const input of def.inputs ?? []) paths.push('input.' + input.name);
    for (const node of def.nodes)
      if (node.id !== except) {
        paths.push('nodes.' + node.id);
        if (node.type === 'map')
          for (const key of Object.keys(node.inputs ?? {}))
            paths.push('nodes.' + node.id + '.' + key);
      }
  }
  return paths.map((value) => ({ value, label: value }));
}
export function validKey(name: string) {
  return (
    /^[a-zA-Z0-9_-]{1,80}$/.test(name) && !['constructor', 'prototype', '__proto__'].includes(name)
  );
}
export const dataTypes: { value: WorkflowType; label: string }[] = [
  { value: 'string', label: '文本' },
  { value: 'number', label: '数字' },
  { value: 'boolean', label: '布尔值' },
  { value: 'object', label: '对象' },
  { value: 'array', label: '数组' },
];
export function parseValue(text: string, type?: WorkflowType): WorkflowValue {
  if (type === 'string') return text;
  const value: unknown = JSON.parse(text);
  if (type && (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value) !== type)
    throw new Error('输入类型不匹配');
  return value as WorkflowValue;
}
export function snapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
