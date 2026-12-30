import type { FontStrokesGlyph } from './fontStrokesOutline';

export {
  fontStrokesKeyOf,
  fontStackOfKey,
  fontLabelOfKey,
  fontWeightOfKey,
  normalizeFontStrokesWeight,
} from './fontStrokesKey';
export { isModelChar } from './fontStrokesRaster';
export { EM_UNITS, type FontStrokesGlyph } from './fontStrokesOutline';

const NOOP = (): void => undefined;

export const registerFontStrokesConsumer = (_input: {
  fontKey: string;
  chars?: string;
}): (() => void) => NOOP;

export const getFontStrokes = (_fontKey: string, _ch: string): FontStrokesGlyph | null => null;

export const subscribeFontStrokes = (_listener: (fontKey: string) => void): (() => void) => NOOP;
