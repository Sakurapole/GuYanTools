export interface TerminalReplayInputTarget {
  options: {
    disableStdin?: boolean;
  };
}

export function shouldSuppressTerminalResponses(
  lastRenderedBuffer: string,
  nextBuffer: string,
  hasRenderedBuffer = false
) {
  return !hasRenderedBuffer || !nextBuffer.startsWith(lastRenderedBuffer);
}

export function setTerminalReplayInputSuppressed(
  target: TerminalReplayInputTarget,
  suppressed: boolean
) {
  const previousValue = target.options.disableStdin ?? false;
  if (suppressed) {
    target.options.disableStdin = true;
  }

  return () => {
    target.options.disableStdin = previousValue;
  };
}
