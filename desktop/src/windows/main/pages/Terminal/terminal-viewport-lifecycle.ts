export interface TerminalViewportSize {
  width: number;
  height: number;
}

export function restoreTerminalViewport(
  size: TerminalViewportSize,
  fit: () => void,
  scrollToBottom: () => void,
  resize: () => void
): boolean {
  if (size.width <= 0 || size.height <= 0) return false;
  fit();
  scrollToBottom();
  resize();
  return true;
}
