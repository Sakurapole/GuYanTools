export interface KnowledgeImagePreviewSize {
  width: number;
  height: number;
}

export function getKnowledgeImagePreviewSize(
  naturalWidth: number,
  naturalHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  zoom: number
): KnowledgeImagePreviewSize {
  if (
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    zoom <= 0
  ) {
    return { width: 0, height: 0 };
  }

  const fitScale = Math.min(viewportWidth / naturalWidth, viewportHeight / naturalHeight);
  return {
    width: Math.round(naturalWidth * fitScale * zoom),
    height: Math.round(naturalHeight * fitScale * zoom),
  };
}
