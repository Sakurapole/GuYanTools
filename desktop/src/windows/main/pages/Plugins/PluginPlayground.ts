import type { PluginWidgetView } from '@guyantools/plugin-sdk';

export const demoCard = JSON.stringify(
  { value: '12 / 20', message: '今日任务', progress: 60, rows: [{ label: '待完成', value: 8 }] },
  null,
  2
);

export function readCard(text: string): PluginWidgetView | undefined {
  if (text.length > 8192) return;
  let card: PluginWidgetView;
  try {
    card = JSON.parse(text);
  } catch {
    return;
  }
  const scalar = (value: unknown) =>
    typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
  if (
    !card ||
    typeof card !== 'object' ||
    Array.isArray(card) ||
    !Object.keys(card).length ||
    Object.keys(card).some((k) => !['message', 'value', 'progress', 'rows'].includes(k))
  )
    return;
  if (card.value !== undefined && !scalar(card.value)) return;
  if (card.message !== undefined && typeof card.message !== 'string') return;
  if (
    card.progress !== undefined &&
    (!Number.isFinite(card.progress) || card.progress < 0 || card.progress > 100)
  )
    return;
  if (
    card.rows !== undefined &&
    (!Array.isArray(card.rows) ||
      card.rows.length > 12 ||
      card.rows.some((r) => !r || typeof r.label !== 'string' || !scalar(r.value)))
  )
    return;
  return card;
}
