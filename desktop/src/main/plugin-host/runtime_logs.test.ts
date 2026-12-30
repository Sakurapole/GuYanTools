import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLUGIN_LOG_PAGE_SIZE } from '@/contracts/plugin_runtime_logs';
import { PluginRuntimeLogs, capturePluginConsole, capturePluginOutput } from './runtime_logs';

describe('PluginRuntimeLogs', () => {
  let directory: string;
  let date: Date;
  let logs: PluginRuntimeLogs;
  const query = { pluginId: 'example.one', date: '2026-12-23' };

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'guyantools-runtime-logs-'));
    date = new Date(2026, 11, 23, 12);
    logs = new PluginRuntimeLogs(directory, () => date);
  });

  afterEach(async () => {
    await logs.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('keeps more than the old retention limits and pages after restart', async () => {
    for (let index = 0; index < 4100; index++) {
      logs.append(query.pluginId, 'logger', 'info', `message ${index}`);
    }
    await logs.close();
    logs = new PluginRuntimeLogs(directory, () => date);

    const recent = await logs.list(query);
    expect(recent.entries).toHaveLength(PLUGIN_LOG_PAGE_SIZE);
    expect(recent.entries[0].message).toBe('message 4099');
    expect(recent.hasOlder).toBe(true);
    const older = await logs.list({ ...query, before: recent.entries.at(-1)!.id });
    expect(older.entries[0].message).toBe('message 3899');
    expect((await logs.list({ ...query, search: 'message 0' })).entries).toHaveLength(1);
    expect((await logs.list({ ...query, pluginId: 'example.two' })).entries).toEqual([]);
  });

  it('archives a completed week and keeps both dates readable with filters', async () => {
    logs.append(query.pluginId, 'native', 'info', 'First song');
    date = new Date(2026, 11, 24, 12);
    logs.append(query.pluginId, 'native', 'error', 'Second song');
    await logs.rotate();
    const pluginDirectory = path.join(directory, 'plugin-example.one_');
    expect((await readdir(pluginDirectory)).filter((file) => file.endsWith('.gz'))).toHaveLength(0);
    const firstSegment = (await readdir(pluginDirectory))[0];
    const firstContents = await readFile(path.join(pluginDirectory, firstSegment));

    await logs.close();
    date = new Date(2026, 11, 28, 0);
    logs = new PluginRuntimeLogs(directory, () => date);
    await logs.rotate();
    expect(await readdir(pluginDirectory)).toEqual([
      expect.stringMatching(/^2026-12-21\..+\.jsonl\.gz$/),
    ]);
    expect(await logs.dates(query.pluginId)).toEqual({
      today: '2026-12-28',
      dates: ['2026-12-28', '2026-12-24', '2026-12-23'],
    });
    expect((await logs.list(query)).entries).toMatchObject([{ message: 'First song' }]);
    expect(
      (await logs.list({ ...query, date: '2026-12-24', level: 'error', search: 'second' })).entries
    ).toMatchObject([{ message: 'Second song' }]);

    // A prior process can exit after publishing the archive but before removing a source.
    await writeFile(path.join(pluginDirectory, firstSegment), firstContents);
    expect((await logs.list(query)).entries).toHaveLength(1);
    await logs.close();
    logs = new PluginRuntimeLogs(directory, () => date);
    await logs.rotate();
    expect(await readdir(pluginDirectory)).toHaveLength(1);
  });

  it('returns only newly written entries for an active cursor', async () => {
    const first = await logs.list(query);
    logs.append(query.pluginId, 'native', 'info', 'First');
    const initialized = await logs.list({ ...query, live: first.live });
    expect(initialized.incremental).toBe(false);
    logs.append(query.pluginId, 'native', 'info', 'Second');
    const latest = await logs.list({ ...query, live: initialized.live });
    expect(latest.incremental).toBe(true);
    expect(latest.entries).toMatchObject([{ message: 'Second' }]);
  });

  it('does not remove a daily file if an archive cannot be read', async () => {
    logs.append(query.pluginId, 'native', 'info', 'Still available');
    await logs.close();
    const pluginDirectory = path.join(directory, 'plugin-example.one_');
    const [source] = await readdir(pluginDirectory);
    await writeFile(
      path.join(pluginDirectory, '2026-12-21.00000000-0000-0000-0000-000000000000.jsonl.gz'),
      'Incomplete gzip'
    );
    date = new Date(2026, 11, 28, 0);
    logs = new PluginRuntimeLogs(directory, () => date);
    await expect(logs.rotate()).rejects.toThrow();
    expect(await readdir(pluginDirectory)).toContain(source);
  });

  it('redacts sensitive metadata keys and bounds nested metadata', async () => {
    logs.append(query.pluginId, 'logger', 'error', 'Request failed', {
      authorization: 'secret',
      context: { password: 'hidden', reason: 'offline' },
    });

    const { entries } = await logs.list(query);
    expect(entries[0].meta).toContain("authorization: '[REDACTED]'");
    expect(entries[0].meta).toContain("password: '[REDACTED]'");
  });

  it('captures complete UTF-8 process lines as they stream in', async () => {
    const sink = vi.fn();
    const source = Readable.from([
      Buffer.from([0xe7, 0x81]),
      Buffer.from([0xb5, 0xe5, 0x8a, 0xa8, 0x0a]),
    ]);
    capturePluginOutput(source, 'info', sink);
    await new Promise<void>((resolve) => source.once('end', resolve));

    expect(sink).toHaveBeenCalledWith('info', '灵动');
  });

  it('retains browser console severity and origin metadata', () => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const contents = {
      on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
        handlers.set(event, handler);
      }),
    };
    const sink = vi.fn();
    capturePluginConsole(contents as never, sink);
    handlers.get('console-message')?.({
      level: 2,
      message: 'render failed',
      sourceId: 'plugin://entry.js',
      lineNumber: 42,
    });

    expect(sink).toHaveBeenCalledWith('error', 'render failed', {
      sourceId: 'plugin://entry.js',
      lineNumber: 42,
    });
  });
});
