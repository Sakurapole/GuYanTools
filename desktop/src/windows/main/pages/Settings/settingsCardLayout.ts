import type {
  AppSettingsCardPlacement,
  AppSettingsCardPlacements,
  AppSettingsTabId,
} from '@/contracts/app_config';
import { findWallPosition, type WallRect } from '../../components/CompArea/wallLayout';

export const SETTINGS_CARD_GAP = 6;
export const SETTINGS_CARD_INSET = 10;

export const settingsCategories: Record<AppSettingsTabId, { label: string; description: string }> =
  {
    general: { label: '基础设置', description: '外观、字体、系统路径与更新' },
    'file-transfer': { label: '文件传输', description: '联动浏览、文件预览与传输安全' },
    'web-security': { label: 'WebView', description: '域名策略、页面保活、扩展与脚本' },
    plugins: { label: '插件配置', description: '运行策略、网络白名单与独立配置' },
    terminal: { label: '终端', description: '默认会话、渲染模式与 SSH 重连' },
    'multi-device-clipboard': { label: '多设备剪贴板', description: '同步限制、配对设备与网卡' },
    'sync-center': { label: '同步中心', description: '同步状态、配置档案与冲突处理' },
    knowledge: { label: '知识库', description: '附件目录、预览缓存与画布授权' },
    'quick-launch': { label: '快速启动', description: '启动行为、窗口外观与搜索源' },
    shortcuts: { label: '快捷键', description: '系统、终端、速记与快速启动' },
  };

export interface SettingsCardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Responsive starting slots. Custom locations are in world coordinates, independent of the camera.
export function settingsCardRects(
  width: number,
  height: number,
  count: number,
  baseFontSize = 16
): SettingsCardRect[] {
  const scale = Math.max(1, baseFontSize / 16);
  const inset = SETTINGS_CARD_INSET;
  const gap = SETTINGS_CARD_GAP;
  const available = Math.max(1, Math.min(width - inset * 2, 1440));
  const left = Math.round((width - available) / 2);
  const slots: SettingsCardRect[] = [];
  let top = inset;

  const wide = available >= 880 * scale && count >= 6;
  const rowHeight = Math.round((wide ? 166 : 188) * scale);
  if (wide) {
    const inner = available - 2 * gap;
    const first = Math.round(inner * 0.35);
    const middle = Math.round(inner * 0.42);
    const right = inner - first - middle;
    // Fit the continuation row when possible without crushing the shorter tiles.
    const space = height - 2 * inset - (count > 6 ? rowHeight + gap : 0);
    const block = Math.round(Math.max(476 * scale, Math.min(588 * scale, space)));
    const upper = Math.round(block * 0.43);
    const lower = block - upper - gap;
    const small = Math.round((lower - gap) * 0.4);
    const next = left + first + gap;
    slots.push(
      { x: left, y: top, width: first, height: upper },
      { x: next, y: top, width: middle, height: upper },
      { x: next + middle + gap, y: top, width: right, height: block },
      { x: left, y: top + upper + gap, width: first, height: lower - gap - small },
      { x: next, y: top + upper + gap, width: middle, height: lower },
      { x: left, y: top + block - small, width: first, height: small }
    );
    top += block + gap;
  }

  const columns = wide ? 4 : available >= 552 * scale ? 2 : 1;
  const step = (available + gap) / columns;
  for (let i = 0, remaining = count - slots.length; i < remaining; i++) {
    const col = i % columns;
    const start = Math.round(col * step);
    slots.push({
      x: left + start,
      y: top + Math.floor(i / columns) * (rowHeight + gap),
      width: Math.round((col + 1) * step) - start - gap,
      height: rowHeight,
    });
  }
  return slots;
}

export function layoutSettingsCards(
  slots: readonly SettingsCardRect[],
  order: readonly AppSettingsTabId[],
  placements: AppSettingsCardPlacements,
  active?: AppSettingsTabId
): SettingsCardRect[] {
  const rects = order.map((id, i) => ({
    ...slots[i],
    ...placements[id]?.position,
    ...placements[id]?.size,
  }));
  const occupied: WallRect[] = [];
  const priority = (id: AppSettingsTabId) =>
    id === active ? 0 : placements[id]?.position ? 1 : placements[id]?.size ? 2 : 3;
  const indices = order.map((_, i) => i).sort((a, b) => priority(order[a]) - priority(order[b]));
  const padded = ({ x, y, width, height }: SettingsCardRect): WallRect => ({
    col: x,
    row: y,
    colSpan: width + SETTINGS_CARD_GAP,
    rowSpan: height + SETTINGS_CARD_GAP,
  });

  // Place explicit anchors first, then push neighbours by just the overlap.
  // Reserving every automatic slot up front would eject adjacent cards off screen.
  for (const i of indices) {
    const candidate = padded(rects[i]);
    const { col, row } = findWallPosition(candidate, candidate, occupied);
    rects[i].x = col;
    rects[i].y = row;
    occupied.push(padded(rects[i]));
  }
  return rects;
}

export function editCardPlacement(
  slots: readonly SettingsCardRect[],
  order: readonly AppSettingsTabId[],
  placements: AppSettingsCardPlacements,
  id: AppSettingsTabId,
  patch: AppSettingsCardPlacement
) {
  const next = { ...placements };
  const updated = { ...next[id], ...patch };
  if (!updated.position && !updated.size) delete next[id];
  else next[id] = updated;

  if (patch.position || patch.size) {
    // The latest explicit edit wins. Persist any displaced manual anchors, never a
    // temporary reflow of automatic cards triggered by a change in window size.
    const before = layoutSettingsCards(slots, order, placements);
    const layout = layoutSettingsCards(slots, order, next, id);
    order.forEach((key, i) => {
      if (key === id || !next[key]) return;
      const { x, y } = layout[i];
      if (x !== before[i].x || y !== before[i].y) next[key] = { ...next[key], position: { x, y } };
    });
  }
  return next;
}

// Sorting moves the contents between slots. A custom size stays with its own tab.
export function reorderCardPlacements(
  current: readonly AppSettingsTabId[],
  order: readonly AppSettingsTabId[],
  placements: AppSettingsCardPlacements
) {
  const next: AppSettingsCardPlacements = {};
  order.forEach((id, i) => {
    const position = placements[current[i]]?.position;
    const size = placements[id]?.size;
    if (position || size) next[id] = { position, size };
  });
  return next;
}

export function moveSettingsCard(order: readonly AppSettingsTabId[], from: number, to: number) {
  if (from === to || from < 0 || from >= order.length || to < 0 || to >= order.length) return;
  const next = [...order];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
