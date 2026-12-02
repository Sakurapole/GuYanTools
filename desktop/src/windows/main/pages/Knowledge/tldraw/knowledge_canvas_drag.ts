export interface KnowledgeCanvasClickSuppression {
  value: boolean;
}

export function markKnowledgeCanvasDragCreated(guard: KnowledgeCanvasClickSuppression) {
  guard.value = true;
}

export function consumeKnowledgeCanvasClickSuppression(guard: KnowledgeCanvasClickSuppression) {
  if (!guard.value) return false;
  guard.value = false;
  return true;
}

export function resetKnowledgeCanvasClickSuppression(guard: KnowledgeCanvasClickSuppression) {
  guard.value = false;
}
