export interface TerminalPathLink {
  startIndex: number;
  endIndex: number;
  path: string;
}

export function terminalBufferLineIndex(providerLineNumber: number) {
  return Math.max(0, providerLineNumber - 1);
}

export function terminalLinkRange(
  providerLineNumber: number,
  startIndex: number,
  endIndex: number
) {
  return {
    start: { x: startIndex + 1, y: providerLineNumber },
    end: { x: endIndex, y: providerLineNumber },
  };
}

const quotedPathPattern = /(["'])([^"']+?)\1/g;
const urlPattern = /\b(?:https?|ftp|file):\/\/[^\s"'<>]+/gi;
const unquotedPathPattern =
  /(?:[A-Za-z]:[\\/](?:[^\\/\s"'<>|]+[\\/])*[^\\/\s"'<>|]*|(?:\\\\|\/\/)[^\\/\s]+[\\/][^\\/\s]+(?:[\\/][^\\/\s]+)*|(?<![\w:])\/(?!\/)(?:[^/\s"'<>|]+\/)*[^/\s"'<>|]*|(?:\.{1,2}[\\/])(?:[^\\/\s"'<>|]+[\\/])*[^\\/\s"'<>|]*|[A-Za-z0-9_.-]+(?:[\\/][^\\/\s"'<>|]+)+|(?<![\w.-])[\w.-]+\.(?:db|sqlite|sqlite3|txt|log|json|ya?ml|toml|xml|html?|css|scss|js|jsx|ts|tsx|rs|py|go|java|kt|c|cc|cpp|h|hpp|md|pdf|png|jpe?g|gif|webp|svg|zip|gz|tar|exe|dll|node)(?![\w.-]*))/gi;

export function findTerminalPathLinks(text: string): TerminalPathLink[] {
  const matches: TerminalPathLink[] = [];
  const occupied: Array<{ start: number; end: number }> = [];
  const urls = [...text.matchAll(urlPattern)].map((match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));

  for (const match of text.matchAll(quotedPathPattern)) {
    const quotedValue = match[2];
    if (!isPathCandidate(quotedValue)) continue;
    const quoteOffset = match[0].indexOf(quotedValue);
    const startIndex = (match.index ?? 0) + quoteOffset;
    const endIndex = startIndex + quotedValue.length;
    if (overlapsAny(startIndex, endIndex, urls)) continue;
    matches.push({ startIndex, endIndex, path: quotedValue });
    occupied.push({ start: startIndex, end: endIndex });
  }

  for (const match of text.matchAll(unquotedPathPattern)) {
    const path = trimTrailingPunctuation(match[0]);
    if (!path || !isPathCandidate(path)) continue;
    const startIndex = match.index ?? 0;
    const endIndex = startIndex + path.length;
    if (overlapsAny(startIndex, endIndex, urls)) continue;
    if (occupied.some((range) => startIndex < range.end && endIndex > range.start)) continue;
    matches.push({ startIndex, endIndex, path });
  }

  return matches.sort((left, right) => left.startIndex - right.startIndex);
}

export function resolveTerminalPath(targetPath: string, workingDirectory = ''): string | null {
  const path = targetPath.trim();
  if (!path) return null;

  const isWindowsAbsolute = /^[a-z]:[\\/]/i.test(path) || /^(?:\\\\|\/\/)/.test(path);
  const isPosixAbsolute = path.startsWith('/') && !path.startsWith('//');
  const absolutePath =
    isWindowsAbsolute || isPosixAbsolute ? path : joinWorkingDirectory(workingDirectory, path);
  return absolutePath ? normalizeLocalPath(absolutePath) : null;
}

function isPathCandidate(path: string) {
  return /^(?:[a-z]:[\\/]|\\\\|\/\/|\/(?!\/)|\.{1,2}[\\/]|[A-Za-z0-9_.-]+[\\/])|\.[a-z0-9]{1,12}$/i.test(
    path
  );
}

function trimTrailingPunctuation(path: string) {
  return path.replace(/[.,;:!?)}\]]+$/g, '');
}

function overlapsAny(start: number, end: number, ranges: Array<{ start: number; end: number }>) {
  return ranges.some((range) => start < range.end && end > range.start);
}

function joinWorkingDirectory(workingDirectory: string, targetPath: string) {
  if (!workingDirectory || !isAbsoluteLocalPath(workingDirectory)) return null;
  const separator = workingDirectory.includes('\\') ? '\\' : '/';
  return workingDirectory.replace(/[\\/]$/, '') + separator + targetPath;
}

function isAbsoluteLocalPath(path: string) {
  return /^[a-z]:[\\/]/i.test(path) || /^(?:\\\\|\/\/|\/(?!\/))/.test(path);
}

function normalizeLocalPath(path: string) {
  const isWindows = /^[a-z]:[\\/]/i.test(path) || /^(?:\\\\|\/\/)/.test(path);
  const separator = isWindows ? '\\' : '/';
  let root: string;
  let remainder: string;
  if (isWindows && /^(?:\\\\|\/\/)/.test(path)) {
    const uncMatch = path.match(/^(?:\\\\|\/\/)([^\\/]+)[\\/]+([^\\/]+)(?:[\\/]+)?(.*)$/);
    if (!uncMatch) return null;
    root = '\\\\' + uncMatch[1] + '\\' + uncMatch[2] + '\\';
    remainder = uncMatch[3].replace(/[\\/]+/g, separator);
  } else if (isWindows) {
    const driveMatch = path.match(/^([a-z]:)[\\/](.*)$/i);
    if (!driveMatch) return null;
    root = driveMatch[1] + separator;
    remainder = driveMatch[2].replace(/[\\/]+/g, separator);
  } else if (path.startsWith('/')) {
    root = '/';
    remainder = path.slice(1).replace(/\/+/, '/');
  } else {
    return null;
  }

  const segments: string[] = [];
  for (const segment of remainder.split(separator)) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return root + segments.join(separator);
}
