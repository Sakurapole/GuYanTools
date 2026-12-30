import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type Dirent } from 'node:fs';
import { readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { PLUGIN_LOG_ARCHIVE_DAYS } from '@/contracts/plugin_runtime_logs';

const dayPattern = '\\d{4}-\\d{2}-\\d{2}';
const segmentPattern = new RegExp(`^(${dayPattern})\\.[a-f0-9-]{36}\\.jsonl$`);
const archivePattern = new RegExp(`^(${dayPattern})\\.[a-f0-9-]{36}\\.jsonl\\.gz$`);

export function localLogDate(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function logWeek(date: string) {
  const monday = new Date(`${date}T00:00:00Z`);
  monday.setUTCDate(
    monday.getUTCDate() -
      ((monday.getUTCDay() + PLUGIN_LOG_ARCHIVE_DAYS - 1) % PLUGIN_LOG_ARCHIVE_DAYS)
  );
  return monday.toISOString().slice(0, 10);
}

export function nextLogWeek(now: Date) {
  const monday = new Date(now);
  const daysSinceMonday = (monday.getDay() + PLUGIN_LOG_ARCHIVE_DAYS - 1) % PLUGIN_LOG_ARCHIVE_DAYS;
  monday.setDate(monday.getDate() + PLUGIN_LOG_ARCHIVE_DAYS - daysSinceMonday);
  monday.setHours(0, 0, 0, 0);
  return monday;
}

export async function listLogFiles(directory: string) {
  const files = await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException): Dirent[] => {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  );
  return files
    .filter((file) => file.isFile())
    .map(({ name }) => name)
    .sort();
}

export function segmentDate(name: string) {
  return segmentPattern.exec(name)?.[1];
}

export function archiveWeek(name: string) {
  return archivePattern.exec(name)?.[1];
}

export async function* logLines(file: string, compressed = false, start = 0, end?: number) {
  const fileStream = createReadStream(file, { start, end });
  const input = compressed ? fileStream.pipe(createGunzip()) : fileStream;
  if (compressed) fileStream.on('error', (error) => input.destroy(error));
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    yield* lines;
  } finally {
    lines.close();
    input.destroy();
    fileStream.destroy();
  }
}

export function archiveSegments(header: string | undefined): string[] {
  const segments: unknown = header && JSON.parse(header);
  if (
    !Array.isArray(segments) ||
    segments.some((name) => typeof name !== 'string' || !segmentDate(name))
  ) {
    throw new Error('Invalid runtime log archive header');
  }
  return segments;
}

export async function listArchiveSegments(file: string) {
  for await (const line of logLines(file, true)) return archiveSegments(line);
  throw new Error('Missing runtime log archive header');
}

export async function archiveLogWeeks(directory: string, currentWeek: string) {
  const files = await listLogFiles(directory);
  const archived = new Set<string>();
  const weeks = new Map<string, string[]>();
  for (const name of files) {
    if (archiveWeek(name)) {
      for (const segment of await listArchiveSegments(path.join(directory, name)))
        archived.add(segment);
    }
  }
  for (const name of files) {
    const date = segmentDate(name);
    if (!date) continue;
    if (archived.has(name)) {
      await rm(path.join(directory, name), { force: true });
      continue;
    }
    const week = logWeek(date);
    if (week >= currentWeek) continue;
    const segments = weeks.get(week) ?? [];
    segments.push(name);
    weeks.set(week, segments);
  }
  for (const [week, segments] of weeks) {
    const output = path.join(directory, `${week}.${randomUUID()}.jsonl.gz`);
    const temporary = `${output}.tmp`;
    const contents = async function* () {
      yield `${JSON.stringify(segments)}\n`;
      for (const segment of segments) {
        yield* createReadStream(path.join(directory, segment));
        yield '\n';
      }
    };
    try {
      await pipeline(
        contents(),
        createGzip(),
        createWriteStream(temporary, { flags: 'wx', mode: 0o600 })
      );
      await rename(temporary, output);
    } finally {
      await rm(temporary, { force: true });
    }
    for (const segment of segments) await rm(path.join(directory, segment), { force: true });
  }
}
