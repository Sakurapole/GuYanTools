import { ArrowShapeUtil, GeoShapeUtil, NoteShapeUtil, TextShapeUtil, T } from 'tldraw';
import { readCanvasFontSizeOverride } from './knowledge_font_size';

const fontSize = T.number.optional();

export class KnowledgeTextShapeUtil extends TextShapeUtil.configure({
  getCustomDisplayValues: (_editor, shape) => {
    const value = readCanvasFontSizeOverride(shape);
    return value === undefined ? {} : { fontSize: value };
  },
}) {
  static override props = { ...TextShapeUtil.props, fontSize };

  override onBeforeUpdate(previous: Parameters<TextShapeUtil['onBeforeUpdate']>[0], next: Parameters<TextShapeUtil['onBeforeUpdate']>[1]) {
    return super.onBeforeUpdate(previousWithChangedSize(previous, next), next);
  }
}

export class KnowledgeArrowShapeUtil extends ArrowShapeUtil.configure({
  getCustomDisplayValues: (_editor, shape) => labelFontSize(shape),
}) {
  static override props = { ...ArrowShapeUtil.props, fontSize };
}

export class KnowledgeGeoShapeUtil extends GeoShapeUtil.configure({
  getCustomDisplayValues: (_editor, shape) => labelFontSize(shape),
}) {
  static override props = { ...GeoShapeUtil.props, fontSize };

  override onBeforeUpdate(...[previous, next]: Parameters<GeoShapeUtil['onBeforeUpdate']>) {
    return super.onBeforeUpdate(previousWithChangedSize(previous, next), next);
  }
}

export class KnowledgeNoteShapeUtil extends NoteShapeUtil.configure({
  getCustomDisplayValues: (_editor, shape) => labelFontSize(shape),
}) {
  static override props = { ...NoteShapeUtil.props, fontSize };

  override onBeforeUpdate(...[previous, next]: Parameters<NoteShapeUtil['onBeforeUpdate']>) {
    return super.onBeforeUpdate(previousWithChangedSize(previous, next), next);
  }
}

function labelFontSize(shape: { type: string; props: object }) {
  const value = readCanvasFontSizeOverride(shape);
  return value === undefined ? {} : { labelFontSize: value };
}

// The native note and geo utilities recalculate text bounds when the size style changes.
function previousWithChangedSize<Shape extends { type: string; props: { size: string } }>(previous: Shape, next: Shape): Shape {
  if (readCanvasFontSizeOverride(previous) === readCanvasFontSizeOverride(next)) return previous;
  return { ...previous, props: { ...previous.props, size: next.props.size === 's' ? 'm' : 's' } };
}

export const knowledgeNativeTextShapeUtils = [
  KnowledgeTextShapeUtil, KnowledgeArrowShapeUtil, KnowledgeGeoShapeUtil, KnowledgeNoteShapeUtil,
];

export function mergeKnowledgeShapeUtils<T extends { type: string }>(
  defaults: readonly T[],
  overrides: readonly T[]
): T[] {
  const byType = new Map(defaults.map((util) => [util.type, util]));
  for (const util of overrides) byType.set(util.type, util);
  return [...byType.values()];
}
