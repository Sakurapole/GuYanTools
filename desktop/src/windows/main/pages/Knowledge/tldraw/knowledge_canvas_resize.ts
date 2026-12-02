export interface KnowledgeResizableProps {
  w: number;
  h: number;
}

export function resizeKnowledgeBox(
  initial: KnowledgeResizableProps,
  scaleX: number,
  scaleY: number,
  minSize = 32
): KnowledgeResizableProps {
  return {
    w: Math.max(minSize, Math.abs(initial.w * scaleX)),
    h: Math.max(minSize, Math.abs(initial.h * scaleY)),
  };
}
