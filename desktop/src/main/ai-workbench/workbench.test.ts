import { tmpdir } from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiEvent, AiImageDraft, AiTopic, AiProviderEdit } from '@/contracts/ai_workbench';
import { AiWorkbench } from './workbench';
import type { WorkbenchDb, WorkbenchEnvironment } from './storage';
import type { Transport } from './http';
import { servicesSchema } from './validation';

interface Row {
  bucket: string;
  id: string;
  value?: Record<string, unknown>;
}
class TestDb implements WorkbenchDb {
  rows = new Map<string, Row>();
  failing = false;
  snapshot() {
    return JSON.stringify([...this.rows.values()]);
  }
  apply(input: string) {
    if (this.failing) throw Error('write failed');
    const rows: Row[] = JSON.parse(input);
    for (const row of rows) {
      const key = row.bucket + ':' + row.id;
      if (row.value) this.rows.set(key, row);
      else this.rows.delete(key);
    }
  }
}
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
const service: AiProviderEdit = {
  id: 'test',
  protocol: 'openai',
  baseUrl: 'https://api.example/v1',
  key: 'fixture-credential',
  name: 'test',
  models: [
    { id: 'chat', name: 'chat', capabilities: ['chat', 'vision'], enabled: true },
    { id: 'art', name: 'art', capabilities: ['image', 'edit'], enabled: true },
  ],
  enabled: true,
};
const topic: AiTopic = {
  id: 't1',
  title: '新话题',
  agent: 'general',
  pinned: false,
  draft: '对话测试',
  attachments: [],
  updatedAt: 1,
};
const post = { topic, model: { providerId: 'test', modelId: 'chat' } };
const image: AiImageDraft = {
  topicId: topic.id,
  format: '1536x1024',
  quality: 'low',
  model: { providerId: 'test', modelId: 'art' },
  prompt: '画一片湖',
  references: [],
};
async function fixture(transport: Transport, persistent = true) {
  const db = new TestDb();
  const events: AiEvent[] = [];
  const files = await mkdtemp(path.join(tmpdir(), 'guyan-workbench-'));
  dirs.push(files);
  const env: WorkbenchEnvironment = {
    files,
    db,
    inspect: async (bytes) => ({ width: 1, height: 1, mime: 'image/png', preview: bytes }),
    cipher: {
      available: async () => persistent,
      seal: async (v) => Buffer.from(v),
      unseal: async (b) => b.toString(),
    },
  };
  const init = () => new AiWorkbench(env, transport, (e) => events.push(structuredClone(e)));
  const host = init();
  await host.saveProviders([service]);
  return { host, db, init, events };
}
describe('AI Workbench private storage and run lifetime', () => {
  it('does not expose credentials or reuse a key after endpoint or protocol changes', async () => {
    const send = vi.fn(async () => Response.json({ data: [] }));
    const { host, db, init } = await fixture(send);
    expect(db.snapshot()).not.toContain('fixture-credential');
    expect(JSON.stringify(host.open())).not.toContain('ciphertext');
    expect(host.open().providers[0].credential).toBe('saved');
    const reloaded = init();
    await reloaded.probe({ ...service, key: undefined });
    expect(send).toHaveBeenCalledOnce();
    await expect(
      reloaded.probe({ ...service, key: undefined, baseUrl: 'https://new.example' })
    ).rejects.toThrow('API Key');
    await expect(
      reloaded.probe({ ...service, key: undefined, protocol: 'images' })
    ).rejects.toThrow('API Key');
    expect(send).toHaveBeenCalledOnce();
    await reloaded.saveProviders([{ ...service, key: undefined, baseUrl: 'https://new.example' }]);
    expect(reloaded.open().providers[0].credential).toBe('none');
    expect(db.snapshot()).not.toContain('ciphertext');
  });
  it('holds keys in memory when secure storage is unavailable and rolls back failed saves', async () => {
    const { host, db, init } = await fixture(async () => Response.json({ data: [] }), false);
    expect(host.open().providers[0].credential).toBe('session');
    expect(db.snapshot()).not.toMatch(/fixture-credential|ciphertext/);
    expect(init().open().providers[0].credential).toBe('none');
    db.failing = true;
    await expect(host.saveProviders([])).rejects.toThrow('写入');
    expect(host.open().providers[0].credential).toBe('session');
  });
  it('persists a streamed answer and restores draft, like and retry state without duplicating the user turn', async () => {
    const { host, init, events } = await fixture(
      async () =>
        new Response(
          'data: {"type":"response.output_text.delta","delta":"山河"}\n\ndata: {"type":"response.completed"}\n\n'
        )
    );
    const id = host.send(post);
    await vi.waitFor(() => expect(host.open().messages.at(-1)?.status).toBe('done'));
    const saved = host.open().topics[0];
    expect(saved.draft).toBe('');
    expect(events.map((e) => e.revision)).toEqual([1, 2, 3]);
    host.like(id, true);
    expect(init().open().messages[1]).toMatchObject({ liked: true, text: '山河' });
    host.send({ ...post, topic: { ...saved, draft: '保留这段草稿' }, retry: id });
    await vi.waitFor(() => expect(host.open().messages.at(-1)?.status).toBe('done'));
    expect(host.open().messages).toHaveLength(2);
    expect(host.open().topics[0].draft).toBe('保留这段草稿');
    await host.removeTopic(topic.id);
    expect(init().open().messages).toHaveLength(0);
  });
  it('cancels an active stream, retains partial text and rejects a second submission', async () => {
    let push!: ReadableStreamDefaultController<Uint8Array>;
    const { host } = await fixture(
      async (_url, init) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              push = c;
              c.enqueue(
                new TextEncoder().encode(
                  'data: {"type":"response.output_text.delta","delta":"已收到"}\n\n'
                )
              );
              init.signal?.addEventListener('abort', () => c.close());
            },
          })
        )
    );
    const id = host.send(post);
    expect(() => host.send(post)).toThrow('正在生成');
    await vi.waitFor(() => expect(host.open().messages[1].text).toBe('已收到'));
    expect(push).toBeDefined();
    host.stop(id);
    expect(host.open().messages[1]).toMatchObject({ text: '已收到', status: 'stopped' });
  });
  it('commits image metadata only after file creation and keeps it when the topic is removed', async () => {
    const { host, init } = await fixture(async () =>
      Response.json({ data: [{ b64_json: 'AQID' }] })
    );
    host.saveTopic(topic);
    host.generate(image);
    await vi.waitFor(() => expect(host.open().creations[0].status).toBe('done'));
    const asset = host.open().assets[0];
    expect(host.open().creations[0].assetId).toBe(asset.id);
    await host.removeTopic(topic.id);
    const reopened = init();
    expect(reopened.open().creations[0].topicId).toBeUndefined();
    expect(await reopened.files.dataUrl(asset.id, true)).toBe('data:image/png;base64,AQID');
    expect(() => host.files.get('../bad')).toThrow();
  });
  it('does not publish a late image after cancellation and never replays interrupted jobs', async () => {
    let resolve!: (r: Response) => void;
    const send = vi.fn(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        })
    );
    const { host, init } = await fixture(send);
    const id = host.generate(image);
    expect(() => host.generate(image)).toThrow('正在生成');
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(init().open().creations[0].status).toBe('interrupted');
    expect(send).toHaveBeenCalledOnce();
    host.stop(id);
    resolve(Response.json({ data: [{ b64_json: 'AQID' }] }));
    await new Promise<void>((done) => setTimeout(done, 20));
    expect(host.open().creations[0].status).toBe('stopped');
    expect(host.open().assets).toHaveLength(0);
  });
  it('preserves artwork while referenced in a draft or another edit and deletes only after the last reference', async () => {
    const { host, init } = await fixture(async () =>
      Response.json({ data: [{ b64_json: 'AQID' }] })
    );
    const a = host.generate(image);
    await vi.waitFor(() => expect(host.open().creations[0]?.status).toBe('done'));
    const id = host.open().creations[0].assetId!;
    const b = host.generate({ ...image, references: [id] });
    await vi.waitFor(() => expect(host.open().creations[0]?.status).toBe('done'));
    expect(await host.removeCreation(a)).toEqual([]);
    host.saveTopic({ ...topic, attachments: [id] });
    const removed = await host.removeCreation(b);
    expect(removed).not.toContain(id);
    expect(await host.files.read(id)).toHaveLength(3);
    expect(await host.removeTopic(topic.id)).toEqual([id]);
    expect(init().open().assets).toHaveLength(0);
  });
  it('keeps a pending image separate from a different chat and aborts all work on dispose', async () => {
    const { host } = await fixture(
      async (_url, init) =>
        new Promise((_res, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('closed')));
        })
    );
    host.generate(image);
    host.send({ ...post, topic: { ...topic, id: 'other' } });
    await expect(host.removeTopic('other')).rejects.toThrow('运行中的任务');
    host.dispose();
    expect(host.open().messages[1].status).toBe('stopped');
    expect(host.open().creations[0].status).toBe('stopped');
  });
  it('rejects ambiguous provider or capability sets', () => {
    expect(() => servicesSchema.parse([service, service])).toThrow();
    expect(() => servicesSchema.parse([{ ...service, protocol: 'chat' }])).toThrow();
    expect(() => servicesSchema.parse([{ ...service, key: 'a\nb' }])).toThrow();
  });
});
