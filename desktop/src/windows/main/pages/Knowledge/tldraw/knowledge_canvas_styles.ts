import type { CSSProperties } from 'react';

export interface KnowledgeShapeStyleProps {
  color?: string;
  backgroundColor?: string;
  labelColor?: string;
  fill?: string;
  dash?: string;
  size?: string;
}

const KNOWLEDGE_COLORS: Record<string, string> = {
  black: '#1f2937',
  grey: '#64748b',
  'light-violet': '#a78bfa',
  violet: '#7c3aed',
  blue: '#2563eb',
  'light-blue': '#60a5fa',
  yellow: '#eab308',
  orange: '#f97316',
  green: '#16a34a',
  'light-green': '#4ade80',
  red: '#dc2626',
  'light-red': '#f87171',
  white: '#ffffff',
};

function normalizeHexColor(value: string) {
  if (/^#[0-9a-f]{3}$/i.test(value)) {
    return `#${value
      .slice(1)
      .split('')
      .map((character) => character + character)
      .join('')}`.toLowerCase();
  }
  if (/^#[0-9a-f]{4}$/i.test(value)) {
    return `#${value
      .slice(1)
      .split('')
      .map((character) => character + character)
      .join('')}`.toLowerCase();
  }
  return value.toLowerCase();
}

function resolveKnowledgeColor(value: string | undefined, fallback: string) {
  const candidate = value?.trim() ?? '';
  if (!candidate) return fallback;
  if (KNOWLEDGE_COLORS[candidate]) return KNOWLEDGE_COLORS[candidate];

  const normalized = normalizeHexColor(candidate);
  if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(normalized)) return normalized;
  if (/^(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)\(/i.test(candidate)) {
    return candidate;
  }
  return fallback;
}

const KNOWLEDGE_STROKE_WIDTHS: Record<string, string> = {
  s: '1px',
  m: '2px',
  l: '3px',
  xl: '4px',
};

const KNOWLEDGE_STROKE_DASH_ARRAYS: Record<string, string> = {
  solid: 'none',
  dashed: '8 6',
  dotted: '2 5',
  none: 'none',
};

export function getKnowledgeShapeStyle(props: KnowledgeShapeStyleProps): CSSProperties {
  const color = resolveKnowledgeColor(props.color, KNOWLEDGE_COLORS.blue);
  const backgroundColor = resolveKnowledgeColor(props.backgroundColor, KNOWLEDGE_COLORS.blue);
  const labelColor = resolveKnowledgeColor(props.labelColor, KNOWLEDGE_COLORS.black);
  const fill = props.fill ?? 'semi';
  const fillValue =
    fill === 'none'
      ? 'transparent'
      : fill === 'solid' || fill === 'fill'
        ? `color-mix(in srgb, ${backgroundColor} 28%, var(--ui-surface-panel))`
        : fill === 'pattern' || fill === 'lined-fill'
          ? `repeating-linear-gradient(135deg, color-mix(in srgb, ${backgroundColor} 24%, transparent) 0 4px, transparent 4px 8px), var(--ui-surface-panel)`
          : `color-mix(in srgb, ${backgroundColor} 14%, var(--ui-surface-panel))`;
  const dash =
    props.dash === 'none'
      ? 'none'
      : props.dash === 'dashed'
        ? 'dashed'
        : props.dash === 'dotted'
          ? 'dotted'
          : 'solid';
  const width = KNOWLEDGE_STROKE_WIDTHS[props.size ?? 'm'] ?? KNOWLEDGE_STROKE_WIDTHS.m;
  const dashArray =
    KNOWLEDGE_STROKE_DASH_ARRAYS[props.dash ?? 'solid'] ?? KNOWLEDGE_STROKE_DASH_ARRAYS.solid;

  return {
    '--knowledge-shape-color': color,
    '--knowledge-shape-background-color': backgroundColor,
    '--knowledge-shape-label-color': labelColor,
    '--knowledge-shape-fill': fillValue,
    '--knowledge-shape-dash': dash,
    '--knowledge-shape-dash-array': dashArray,
    '--knowledge-shape-width': width,
  } as CSSProperties;
}
