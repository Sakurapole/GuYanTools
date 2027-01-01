export function parseByteRange(
  value: string | null,
  size: number
): { start: number; end: number } | { invalid: true } | null {
  if (!value || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return { invalid: true };

  const requestedStart = match[1] ? Number(match[1]) : null;
  const requestedEnd = match[2] ? Number(match[2]) : null;
  if (
    (requestedStart !== null && !Number.isSafeInteger(requestedStart)) ||
    (requestedEnd !== null && !Number.isSafeInteger(requestedEnd))
  ) {
    return { invalid: true };
  }

  const isSuffixRange = requestedStart === null;
  const start = isSuffixRange ? Math.max(0, size - (requestedEnd ?? 0)) : requestedStart;
  const end = isSuffixRange ? size - 1 : Math.min(size - 1, requestedEnd ?? size - 1);
  return start <= end && start < size ? { start, end } : { invalid: true };
}
