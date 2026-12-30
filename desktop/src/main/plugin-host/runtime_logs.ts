import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { inspect } from 'node:util';
import type { WebContents } from 'electron';
import {
  PLUGIN_LOG_PAGE_SIZE,
  MAX_PLUGIN_LOG_MESSAGE,
  isPluginLogLevel,
  type PluginLogLevel,
  type PluginLogSource,
  type PluginRuntimeLogEntry,
  type PluginRuntimeLogDates,
  type PluginRuntimeLogPage,
  type PluginRuntimeLogQuery,
} from '@/contracts/plugin_runtime_logs';
import { redactPluginLogMeta } from './security_guards';
import {
  archiveLogWeeks,
  archiveSegments,
  archiveWeek,
  listArchiveSegments,
  listLogFiles,
  localLogDate,
  logLines,
  logWeek,
  nextLogWeek,
  segmentDate,
} from './runtime_log_archive';

export type PluginLogSink = (level: PluginLogLevel, message: string, meta?: unknown) => void;
export type PluginProcessLogSink = (
  pluginId: string,
  level: PluginLogLevel,
  message: string
) => void;

export class PluginRuntimeLogs {
  private readonly session = randomUUID();
  private sequence = 0;
  private currentSegment = '';
  private pending = new Map<string, string[]>();
  private timer?: ReturnType<typeof setTimeout>;
  private archiveTimer?: ReturnType<typeof setTimeout>;
  private work: Promise<unknown> = Promise.resolve();
  private archivedWeek?: string;
  private closed = false;

  constructor(
    private readonly directory: string,
    private readonly now = () => new Date()
  ) {}

  private pluginDirectory(pluginId: string) {
    return path.join(this.directory, `plugin-${encodeURIComponent(pluginId)}_`);
  }

  private run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.work.then(work);
    this.work = next.catch((): undefined => undefined);
    return next;
  }

  private report(error: unknown) {
    console.error('[plugin-runtime-logs]', error);
  }

  private scheduleWrite() {
    if (this.timer || this.closed) return;
    this.timer = setTimeout(() => {
      void this.flush()
        .catch((error) => this.report(error))
        .finally(() => {
          this.timer = undefined;
          if (this.pending.size) this.scheduleWrite();
        });
    }, 200);
    this.timer.unref?.();
  }

  private async writePending() {
    const pending = this.pending;
    this.pending = new Map();
    const results = await Promise.allSettled(
      [...pending].map(async ([file, lines]) => {
        try {
          await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
          const handle = await open(file, 'a', 0o600);
          try {
            const { size } = await handle.stat();
            try {
              await handle.appendFile(`\n${lines.join('\n')}\n`, 'utf8');
            } catch (error) {
              await handle.truncate(size);
              throw error;
            }
          } finally {
            await handle.close();
          }
        } catch (error) {
          this.pending.set(file, lines.concat(this.pending.get(file) ?? []));
          throw error;
        }
      })
    );
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  flush() {
    return this.run(() => this.writePending());
  }

  start() {
    if (this.archiveTimer || this.closed) return;
    this.scheduleRotation();
    void this.rotate().catch((error) => this.report(error));
  }

  private scheduleRotation() {
    const now = this.now();
    this.archiveTimer = setTimeout(
      () => {
        this.scheduleRotation();
        void this.rotate().catch((error) => this.report(error));
      },
      nextLogWeek(now).getTime() - now.getTime()
    );
    this.archiveTimer.unref?.();
  }

  rotate() {
    return this.run(async () => {
      const week = logWeek(localLogDate(this.now()));
      if (week === this.archivedWeek) return;
      await this.writePending();
      const directories = await readdir(this.directory, { withFileTypes: true }).catch(
        (error: NodeJS.ErrnoException): [] => {
          if (error.code === 'ENOENT') return [];
          throw error;
        }
      );
      const errors: unknown[] = [];
      for (const directory of directories) {
        if (!directory.isDirectory() || !directory.name.startsWith('plugin-')) continue;
        try {
          await archiveLogWeeks(path.join(this.directory, directory.name), week);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Failed to archive plugin runtime logs');
      this.archivedWeek = week;
    });
  }

  async close() {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.archiveTimer);
    await this.flush();
  }

  sink(pluginId: string, source: PluginLogSource): PluginLogSink {
    return (level, message, meta) => this.append(pluginId, source, level, message, meta);
  }

  append(
    pluginId: string,
    source: PluginLogSource,
    level: PluginLogLevel,
    message: string,
    meta?: unknown
  ) {
    if (typeof message !== 'string' || this.closed) return;
    const now = this.now();
    const date = localLogDate(now);
    const timestamp = now.getTime();
    if (segmentDate(this.currentSegment) !== date) {
      this.currentSegment = `${date}.${randomUUID()}.jsonl`;
    }
    const id = `${String(timestamp).padStart(13, '0')}.${this.session}.${String(++this.sequence).padStart(12, '0')}`;
    const entry: PluginRuntimeLogEntry = {
      id,
      pluginId,
      timestamp,
      source,
      level,
      message: message.slice(0, MAX_PLUGIN_LOG_MESSAGE),
      ...(meta === undefined
        ? {}
        : {
            meta: inspect(redactPluginLogMeta(meta), {
              depth: 5,
              colors: false,
              customInspect: false,
            }).slice(0, MAX_PLUGIN_LOG_MESSAGE),
          }),
    };
    const file = path.join(this.pluginDirectory(pluginId), this.currentSegment);
    const lines = this.pending.get(file) ?? [];
    lines.push(JSON.stringify({ date, ...entry }));
    this.pending.set(file, lines);
    this.scheduleWrite();
    return entry;
  }

  dates(pluginId: string): Promise<PluginRuntimeLogDates> {
    return this.run(async () => {
      await this.writePending();
      const directory = this.pluginDirectory(pluginId);
      const today = localLogDate(this.now());
      const dates = new Set([today]);
      for (const name of await listLogFiles(directory)) {
        const date = segmentDate(name);
        if (date) dates.add(date);
        if (archiveWeek(name)) {
          for (const segment of await listArchiveSegments(path.join(directory, name))) {
            dates.add(segmentDate(segment)!);
          }
        }
      }
      return { today, dates: [...dates].sort().reverse() };
    });
  }

  list(query: PluginRuntimeLogQuery): Promise<PluginRuntimeLogPage> {
    return this.run(async () => {
      await this.writePending();
      const { pluginId, date, before, level, search } = query;
      const today = localLogDate(this.now());
      const directory = this.pluginDirectory(pluginId);
      const segment = segmentDate(this.currentSegment) === date ? this.currentSegment : '';
      const liveFile = segment ? path.join(directory, segment) : '';
      const offset = liveFile
        ? await stat(liveFile)
            .then(({ size }) => size)
            .catch((error: NodeJS.ErrnoException) => {
              if (error.code === 'ENOENT') return 0;
              throw error;
            })
        : 0;
      const live = { segment, offset };
      const incremental =
        !!query.live && query.live.segment === segment && query.live.offset <= offset;
      const needle = search?.toLowerCase();
      const entries: PluginRuntimeLogEntry[] = [];
      const trimPage = () => {
        entries.sort((a, b) => b.id.localeCompare(a.id));
        entries.length = Math.min(entries.length, PLUGIN_LOG_PAGE_SIZE + 1);
      };
      const collect = (line: string) => {
        if (!line) return;
        let record: PluginRuntimeLogEntry & { date: string };
        try {
          record = JSON.parse(line);
        } catch {
          // A process exit can leave a partial last line.
          return;
        }
        if (
          !record ||
          record.date !== date ||
          record.pluginId !== pluginId ||
          typeof record.id !== 'string' ||
          (before && record.id >= before) ||
          (level && record.level !== level) ||
          (needle &&
            ![record.message, record.meta, record.source].some(
              (value) => typeof value === 'string' && value.toLowerCase().includes(needle)
            ))
        )
          return;
        const { date: _, ...entry } = record;
        entries.push(entry);
        if (entries.length >= 2 * PLUGIN_LOG_PAGE_SIZE) trimPage();
      };

      if (incremental) {
        const start = query.live!.offset;
        if (start < offset) {
          for await (const line of logLines(liveFile, false, start, offset - 1)) collect(line);
        }
      } else {
        const files = await listLogFiles(directory);
        const week = logWeek(date);
        const archived = new Set<string>();
        for (const name of files.filter((file) => archiveWeek(file) === week)) {
          let header = true;
          for await (const line of logLines(path.join(directory, name), true)) {
            if (header) {
              const segments = archiveSegments(line);
              if (!segments.some((file) => segmentDate(file) === date)) break;
              for (const file of segments) archived.add(file);
              header = false;
            } else collect(line);
          }
        }
        for (const name of files) {
          if (segmentDate(name) !== date || archived.has(name)) continue;
          for await (const line of logLines(path.join(directory, name))) collect(line);
        }
      }
      trimPage();
      const hasOlder = entries.length > PLUGIN_LOG_PAGE_SIZE;
      return {
        entries: entries.slice(0, PLUGIN_LOG_PAGE_SIZE),
        hasOlder,
        live,
        incremental,
        today,
      };
    });
  }
}

export function capturePluginConsole(contents: WebContents, sink: PluginLogSink) {
  contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    const numericLevel = Number(level);
    const severity = isPluginLogLevel(level)
      ? level
      : numericLevel === 3
        ? 'debug'
        : numericLevel === 2
          ? 'error'
          : numericLevel === 1
            ? 'warn'
            : 'info';
    sink(severity, message, { sourceId, lineNumber });
  });
}

export function capturePluginOutput(
  stream: NodeJS.ReadableStream | null | undefined,
  level: PluginLogLevel,
  sink: PluginLogSink
) {
  if (!stream) return;
  const decoder = new StringDecoder('utf8');
  let line = '';
  let finished = false;
  const flush = () => {
    if (line.trim()) sink(level, line);
    line = '';
  };
  const consume = (chunk: string) => {
    let start = 0;
    for (let index = 0; index < chunk.length; index++) {
      const char = chunk[index];
      if (char !== '\n' && char !== '\r') continue;
      line += chunk.slice(start, Math.min(index, start + MAX_PLUGIN_LOG_MESSAGE - line.length));
      flush();
      start = index + 1;
    }
    line += chunk.slice(start, start + MAX_PLUGIN_LOG_MESSAGE - line.length);
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    consume(decoder.end());
    flush();
  };
  stream.on('data', (chunk: Buffer | string) =>
    consume(typeof chunk === 'string' ? chunk : decoder.write(chunk))
  );
  stream.once('end', finish);
  stream.once('close', finish);
}
