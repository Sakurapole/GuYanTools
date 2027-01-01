import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AiAsset,
  AiCreation,
  AiMessage,
  AiPreferences,
  AiProvider,
  AiSnapshot,
  AiTopic,
  AiUpload,
} from '@/contracts/ai_workbench';
import { AI_MAX_IMAGE_BYTES } from '@/contracts/ai_workbench';
import { defaultPreferences, defaultProviders } from '@/shared/ai-workbench/models';
import { WorkbenchError } from './validation';
import type { ImageInput } from './images';

interface RecordTypes {
  providers: Omit<AiProvider, 'credential'> & { position: number };
  credentials: { ciphertext: string };
  topics: AiTopic;
  messages: AiMessage;
  assets: AiAsset;
  creations: AiCreation;
  preferences: AiPreferences;
}
type Bucket = keyof RecordTypes;
type Entry = { [K in Bucket]: { bucket: K; id: string; value?: RecordTypes[K] } }[Bucket];
export interface WorkbenchDb {
  snapshot(): string;
  apply(changesJson: string): void;
}
export type ImageInspector = (
  bytes: Buffer
) => Promise<{ mime: string; width: number; height: number; preview: Buffer }>;
export interface Cipher {
  available(): Promise<boolean>;
  seal(text: string): Promise<Buffer>;
  unseal(value: Buffer): Promise<string>;
}
export interface WorkbenchEnvironment {
  db: WorkbenchDb;
  files: string;
  inspect: ImageInspector;
  cipher: Cipher;
}
export class Repository {
  readonly topics = new Map<string, AiTopic>();
  readonly messages = new Map<string, AiMessage>();
  readonly assets = new Map<string, AiAsset>();
  readonly providers = new Map<string, RecordTypes['providers']>();
  readonly credentials = new Map<string, RecordTypes['credentials']>();
  readonly creations = new Map<string, AiCreation>();
  private readonly preferences = new Map<string, AiPreferences>();
  revision = 0;
  constructor(private readonly db: WorkbenchDb) {
    const data: Entry[] = JSON.parse(db.snapshot());
    this.merge(data);
    if (!this.preferences.size) {
      const changes: Entry[] = [
        { bucket: 'preferences', id: 'workspace', value: defaultPreferences() },
      ];
      for (const [position, p] of defaultProviders().entries()) {
        const { credential: _, ...provider } = p;
        changes.push({ bucket: 'providers', id: p.id, value: { ...provider, position } });
      }
      this.write(changes);
    }
    const stale: Entry[] = [];
    const error = '上次操作意外中断，结果未确认。重新提交前请先确认用量。';
    for (const m of this.messages.values())
      if (m.status === 'running')
        stale.push({ bucket: 'messages', id: m.id, value: { ...m, status: 'interrupted', error } });
    for (const c of this.creations.values())
      if (c.status === 'running')
        stale.push({
          bucket: 'creations',
          id: c.id,
          value: { ...c, status: 'interrupted', error },
        });
    if (stale.length) this.write(stale);
  }
  get prefs(): AiPreferences {
    return this.preferences.get('workspace') ?? defaultPreferences();
  }
  private merge(changes: Entry[]) {
    for (const { bucket, id, value } of changes) {
      const table: Map<string, RecordTypes[Bucket]> = this[bucket];
      if (value) table.set(id, value);
      else table.delete(id);
    }
  }
  write(changes: Entry[]) {
    try {
      this.db.apply(JSON.stringify(changes));
    } catch {
      throw new WorkbenchError('无法写入工作台数据库，请检查存储空间或文件权限。');
    }
    this.merge(changes);
  }
  snapshot(providers: AiProvider[]): AiSnapshot {
    const ordered = <T extends { createdAt: number }>(entries: Iterable<T>) =>
      Array.from(entries).sort((a, b) => a.createdAt - b.createdAt);
    return {
      providers,
      topics: [...this.topics.values()],
      messages: ordered(this.messages.values()),
      creations: ordered(this.creations.values()).reverse(),
      assets: [...this.assets.values()],
      preferences: this.prefs,
      revision: this.revision,
    };
  }
  // Delete only files exclusively owned by the removed record. A draft or another version can still use them.
  private release(
    changes: Entry[],
    candidates: Set<string>,
    topicId?: string,
    creationId?: string
  ) {
    for (const row of this.topics.values())
      if (row.id !== topicId) row.attachments.forEach((id) => candidates.delete(id));
    for (const row of this.messages.values())
      if (row.topicId !== topicId) row.attachments.forEach((id) => candidates.delete(id));
    for (const row of this.creations.values())
      if (row.id !== creationId) {
        if (row.assetId) candidates.delete(row.assetId);
        row.references.forEach((id) => candidates.delete(id));
      }
    this.prefs.studio.references.forEach((id) => candidates.delete(id));
    for (const id of candidates) changes.push({ bucket: 'assets', id });
    this.write(changes);
    return [...candidates];
  }
  removeCreation(id: string) {
    const row = this.creations.get(id);
    if (!row) return [];
    if (row.status === 'running') throw new WorkbenchError('请先停止此任务。');
    const changes: Entry[] = [{ bucket: 'creations', id }];
    if (this.prefs.activeCreationId === id)
      changes.push({
        bucket: 'preferences',
        id: 'workspace',
        value: { ...this.prefs, activeCreationId: undefined },
      });
    const candidates = new Set(row.references);
    if (row.assetId) candidates.add(row.assetId);
    return this.release(changes, candidates, undefined, id);
  }
  removeTopic(id: string) {
    const changes: Entry[] = [{ bucket: 'topics', id }];
    const candidates = new Set(this.topics.get(id)?.attachments ?? []);
    for (const message of this.messages.values()) {
      if (message.topicId === id) {
        changes.push({ bucket: 'messages', id: message.id });
        message.attachments.forEach((id) => candidates.add(id));
      }
    }
    for (const c of this.creations.values())
      if (c.topicId === id)
        changes.push({ bucket: 'creations', id: c.id, value: { ...c, topicId: undefined } });
    const prefs = this.prefs;
    if (prefs.topicId === id || prefs.studio.topicId === id)
      changes.push({
        bucket: 'preferences',
        id: 'workspace',
        value: {
          ...prefs,
          topicId: prefs.topicId === id ? undefined : prefs.topicId,
          studio: {
            ...prefs.studio,
            topicId: prefs.studio.topicId === id ? undefined : prefs.studio.topicId,
          },
        },
      });
    return this.release(changes, candidates, id);
  }
}

export class ImageFiles {
  constructor(
    private readonly dir: string,
    private readonly inspect: ImageInspector,
    private readonly repo: Repository
  ) {}
  private file(id: string, thumb: boolean) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new WorkbenchError('图片标识无效。');
    return path.join(this.dir, id + (thumb ? '.thumb.png' : '.original'));
  }
  get(id: string) {
    const a = this.repo.assets.get(id);
    if (!a) throw new WorkbenchError('找不到这张图片，请重新导入。');
    return a;
  }
  async read(id: string, thumb = false) {
    this.get(id);
    try {
      return await fs.readFile(this.file(id, thumb));
    } catch {
      throw new WorkbenchError('图片文件丢失，请重新导入。');
    }
  }
  async dataUrl(id: string, thumb: boolean) {
    const type = thumb ? 'image/png' : this.get(id).mime;
    return 'data:' + type + ';base64,' + (await this.read(id, thumb)).toString('base64');
  }
  async inputs(ids: string[]): Promise<ImageInput[]> {
    const rows = ids.map((id) => this.get(id));
    if (rows.reduce((n, v) => n + v.size, 0) > AI_MAX_IMAGE_BYTES)
      throw new WorkbenchError('一次提交的图片总大小不能超过 20 MB。');
    return Promise.all(
      rows.map(async (row) => ({ mime: row.mime, bytes: await this.read(row.id) }))
    );
  }
  async stage(input: AiUpload): Promise<AiAsset> {
    const bytes = Buffer.isBuffer(input.bytes) ? input.bytes : Buffer.from(input.bytes);
    if (!bytes.length || bytes.length > AI_MAX_IMAGE_BYTES)
      throw new WorkbenchError('图片为空或超过 20 MB。');
    let meta: Awaited<ReturnType<ImageInspector>>;
    try {
      meta = await this.inspect(bytes);
    } catch {
      throw new WorkbenchError('图片无法解码。请检查文件格式和分辨率，支持 PNG、JPEG 和 WebP。');
    }
    const id = randomUUID(),
      title =
        path
          .parse(path.basename(input.name))
          .name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
          .slice(0, 80) || '作品';
    const suffix = meta.mime === 'image/jpeg' ? 'jpg' : meta.mime.slice(6);
    const asset = {
      id,
      name: title + '.' + suffix,
      mime: meta.mime,
      width: meta.width,
      height: meta.height,
      size: bytes.length,
      createdAt: Date.now(),
    };
    await fs.mkdir(this.dir, { recursive: true });
    try {
      await fs.writeFile(this.file(id, false), bytes, { flag: 'wx', mode: 0o600 });
      await fs.writeFile(this.file(id, true), meta.preview, { flag: 'wx', mode: 0o600 });
      return asset;
    } catch {
      await this.discard(id);
      throw new WorkbenchError('无法保存图片，请检查存储空间。');
    }
  }
  async discard(id: string) {
    await Promise.allSettled([fs.unlink(this.file(id, false)), fs.unlink(this.file(id, true))]);
  }
  async import(input: AiUpload) {
    const asset = await this.stage(input);
    try {
      this.repo.write([{ bucket: 'assets', id: asset.id, value: asset }]);
      return asset;
    } catch (error) {
      await this.discard(asset.id);
      throw error;
    }
  }
}
