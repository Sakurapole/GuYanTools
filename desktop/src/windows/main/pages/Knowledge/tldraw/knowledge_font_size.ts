type Preset = 's' | 'm' | 'l' | 'xl';
type FontSizeShape = { type: string; props: object; meta?: object };

export const CANVAS_FONT_SIZE_MIN = 8;
export const CANVAS_FONT_SIZE_MAX = 96;

const labelSizes = { s: 1.125, m: 1.375, l: 1.625, xl: 2 };
const nativeSizeFactors: Partial<Record<string, Record<Preset, number>>> = {
  text: { s: 1.125, m: 1.5, l: 2.25, xl: 2.75 },
  arrow: { s: 1.125, m: 1.25, l: 1.5, xl: 1.75 },
  geo: labelSizes,
  note: labelSizes,
};

const contentSizes: Partial<Record<string, number>> = {
  'knowledge-markdown': 12,
  'knowledge-code': 12,
  'knowledge-rich-text': 13,
  'knowledge-flowchart': 14,
  'knowledge-diagram': 13,
  frame: 12,
};

export function supportsCanvasFontSize(type: string): boolean {
  return Object.hasOwn(nativeSizeFactors, type) || Object.hasOwn(contentSizes, type);
}

export function parseCanvasFontSize(input: unknown): number | undefined {
  const value = typeof input === 'string' && /^\d+$/.test(input.trim()) ? Number(input) : input;
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= CANVAS_FONT_SIZE_MIN && value <= CANVAS_FONT_SIZE_MAX ? value : undefined;
}

export function readCanvasFontSizeOverride(shape: FontSizeShape): number | undefined {
  return parseCanvasFontSize(
    (shape.props as { fontSize?: unknown }).fontSize ??
      (shape.meta as { fontSize?: unknown } | undefined)?.fontSize
  );
}

export function readCanvasFontSize(shape: FontSizeShape, themeFontSize: number): number {
  const override = readCanvasFontSizeOverride(shape);
  if (override !== undefined) return override;
  const factors = nativeSizeFactors[shape.type];
  const size = (shape.props as { size?: Preset }).size ?? 'm';
  return factors ? Math.round(themeFontSize * (factors[size] ?? factors.m)) : contentSizes[shape.type] ?? 13;
}

export function getCanvasFontStyle(fontSize: number | undefined) {
  return fontSize === undefined ? undefined : { '--knowledge-content-font-size': `${fontSize}px` };
}
