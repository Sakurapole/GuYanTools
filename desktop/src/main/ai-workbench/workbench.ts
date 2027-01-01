import { randomUUID } from 'node:crypto';
import type {
  AiCreation,
  AiEvent,
  AiImageDraft,
  AiMessage,
  AiPost,
  AiPreferences,
  AiProviderEdit,
  AiTopic,
  AiUpload,
} from '@/contracts/ai_workbench';
import { streamChat, discoverModels } from './chat';
import { remoteError, type Transport } from './http';
import { checkImageOptions, createImage } from './images';
import { Providers } from './providers';
import { ImageFiles, Repository, type WorkbenchEnvironment } from './storage';
import { WorkbenchError, publicError } from './validation';

type Change = Omit<Extract<AiEvent, { kind: 'change' }>, 'kind' | 'revision'>;
interface Task {
  cancel: () => void;
  topic?: string;
  type: 'chat' | 'image';
}
export class AiWorkbench {
  private readonly repo: Repository;
  private readonly profiles: Providers;
  readonly files: ImageFiles;
  private readonly tasks = new Map<string, Task>();
  private readonly probes = new Set<AbortController>();
  private lastTimestamp = 0;
  constructor(
    environment: WorkbenchEnvironment,
    private readonly transport: Transport,
    private readonly publish: (event: AiEvent) => void
  ) {
    this.repo = new Repository(environment.db);
    this.profiles = new Providers(this.repo, environment.cipher);
    this.files = new ImageFiles(environment.files, environment.inspect, this.repo);
    for (const row of this.repo.messages.values())
      this.lastTimestamp = Math.max(this.lastTimestamp, row.createdAt);
  }
  private now() {
    this.lastTimestamp = Math.max(Date.now(), this.lastTimestamp + 1);
    return this.lastTimestamp;
  }
  private change(payload: Change) {
    this.publish({ kind: 'change', revision: ++this.repo.revision, ...payload });
  }
  open() {
    return this.repo.snapshot(this.profiles.list());
  }
  saveProviders(providers: AiProviderEdit[]) {
    return this.profiles.save(providers);
  }
  async probe(p: AiProviderEdit) {
    const abort = new AbortController();
    this.probes.add(abort);
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(20000)]);
    const start = Date.now();
    try {
      const remote = await this.profiles.remote(p, signal);
      const models = await discoverModels(this.transport, remote);
      return { models, elapsedMs: Date.now() - start };
    } catch (e) {
      throw new WorkbenchError(remoteError(e, signal));
    } finally {
      this.probes.delete(abort);
    }
  }
  saveTopic(topic: AiTopic) {
    topic.attachments.forEach((id) => this.files.get(id));
    this.repo.write([{ bucket: 'topics', id: topic.id, value: topic }]);
  }
  async removeTopic(id: string) {
    for (const task of this.tasks.values())
      if (task.topic === id) throw new WorkbenchError('这个话题仍有运行中的任务，请先停止。');
    const removed = this.repo.removeTopic(id);
    await Promise.all(removed.map((asset) => this.files.discard(asset)));
    return removed;
  }
  async removeCreation(id: string) {
    const removed = this.repo.removeCreation(id);
    await Promise.all(removed.map((asset) => this.files.discard(asset)));
    return removed;
  }
  savePreferences(prefs: AiPreferences) {
    prefs.studio.references.forEach((id) => this.files.get(id));
    this.repo.write([{ bucket: 'preferences', id: 'workspace', value: prefs }]);
  }
  like(id: string, liked: boolean) {
    const msg = this.repo.messages.get(id);
    if (!msg || msg.role !== 'assistant' || msg.status === 'running')
      throw new WorkbenchError('回复不可用。');
    this.repo.write([{ bucket: 'messages', id, value: { ...msg, liked } }]);
  }
  importImage(input: AiUpload) {
    return this.files.import(input);
  }
  stop(id: string) {
    this.tasks.get(id)?.cancel();
  }
  dispose() {
    for (const task of this.tasks.values()) task.cancel();
    for (const abort of this.probes) abort.abort();
    this.profiles.clear();
  }
  send({ topic, model, retry }: AiPost) {
    if ([...this.tasks.values()].some((t) => t.type === 'chat' && t.topic === topic.id))
      throw new WorkbenchError('当前话题已有回复正在生成。');
    const history = [...this.repo.messages.values()]
      .filter((m) => m.topicId === topic.id)
      .sort((a, b) => a.createdAt - b.createdAt);
    let previous: AiMessage | undefined;
    if (retry) {
      if (history.at(-1)?.id !== retry || history.at(-1)?.role !== 'assistant')
        throw new WorkbenchError('只能重试最后一条回复。');
      history.pop();
      previous = history.pop();
      if (previous?.role !== 'user') throw new WorkbenchError('找不到原始问题。');
    }
    const attachments = previous?.attachments ?? topic.attachments;
    const text = previous?.text ?? topic.draft.trim();
    if (!text && !attachments.length) throw new WorkbenchError('请输入消息。');
    const { provider, model: target } = this.profiles.resolve(
      model,
      'chat',
      attachments.length > 0
    );
    attachments.forEach((id) => this.files.get(id));
    const common = {
      topicId: topic.id,
      model,
      agent: topic.agent,
      providerName: provider.name,
      serviceUrl: provider.baseUrl,
      modelName: target.name,
    };
    const user: AiMessage = previous ?? {
      ...common,
      id: randomUUID(),
      role: 'user',
      text,
      attachments,
      status: 'done',
      createdAt: this.now(),
    };
    // A retry replaces only the last reply. No changes to the user's current draft.
    const id = retry || randomUUID();
    const answer: AiMessage = {
      ...common,
      id,
      role: 'assistant',
      text: '',
      attachments: [],
      status: 'running',
      createdAt: this.now(),
    };
    const saved: AiTopic = {
      ...topic,
      model,
      updatedAt: answer.createdAt,
      ...(!previous
        ? {
            draft: '',
            attachments: [],
            title:
              !history.length && topic.title === '新话题'
                ? text.replace(/\s+/g, ' ').slice(0, 42) || '图片对话'
                : topic.title,
          }
        : {}),
    };
    const rows = previous ? [answer] : [user, answer];
    this.repo.write([
      { bucket: 'topics', id: topic.id, value: saved },
      ...rows.map((m) => ({ bucket: 'messages' as const, id: m.id, value: m })),
    ]);
    const controller = new AbortController(),
      signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
    let buffer = '',
      timer: ReturnType<typeof setTimeout> | undefined,
      lastSave = Date.now();
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!buffer || !this.tasks.has(id)) return;
      const delta = buffer;
      buffer = '';
      answer.text += delta;
      this.publish({ kind: 'delta', revision: ++this.repo.revision, id, text: delta });
      if (Date.now() - lastSave > 1500) {
        lastSave = Date.now();
        try {
          this.repo.write([{ bucket: 'messages', id, value: answer }]);
        } catch {
          controller.abort(new WorkbenchError('无法保存部分回复。'));
        }
      }
    };
    const task: Task = {
      type: 'chat',
      topic: topic.id,
      cancel: () => {
        controller.abort();
        finish('stopped');
      },
    };
    const finish = (status: AiMessage['status'], error?: string) => {
      if (this.tasks.get(id) !== task) return;
      flush();
      this.tasks.delete(id);
      const result = { ...answer, status, error };
      try {
        this.repo.write([{ bucket: 'messages', id, value: result }]);
      } catch (e) {
        result.status = 'failed';
        result.error = publicError(e);
        this.repo.messages.set(id, result);
      }
      this.change({ messages: [result] });
    };
    this.tasks.set(id, task);
    this.change({ topic: saved, messages: rows });
    const execute = async () => {
      const remote = await this.profiles.remote(provider, signal);
      // Previous images are not silently sent to a different provider. Only the selected input is uploaded.
      const images = (await this.files.inputs(attachments)).map((a) => ({
        mimeType: a.mime,
        data: a.bytes.toString('base64'),
      }));
      // Keep complete, alternating pairs only. Do not resend a failed/cancelled prompt as a dangling user turn.
      const context: Pick<AiMessage, 'role' | 'text'>[] = [];
      let budget = 120000 - text.length;
      for (let i = history.length - 1; i > 0 && context.length < 24; i -= 2) {
        const question = history[i - 1],
          reply = history[i];
        if (
          question.role !== 'user' ||
          reply.role !== 'assistant' ||
          reply.status !== 'done' ||
          !question.text ||
          !reply.text
        )
          continue;
        budget -= question.text.length + reply.text.length;
        if (budget < 0) break;
        context.unshift(
          { role: 'user', text: question.text },
          { role: 'assistant', text: reply.text }
        );
      }
      signal.throwIfAborted();
      answer.usage = await streamChat(
        this.transport,
        remote,
        {
          model: model.modelId,
          agent: topic.agent,
          messages: [...context, { role: 'user', text }],
          images,
        },
        (part) => {
          if (this.tasks.get(id) !== task) return;
          if (answer.text.length + buffer.length + part.length > 2000000)
            throw new WorkbenchError('回复超过单条消息上限。');
          buffer += part;
          timer ??= setTimeout(flush, 35);
        }
      );
      signal.throwIfAborted();
      finish('done');
    };
    void execute().catch((e) =>
      finish(
        'failed',
        signal.reason instanceof WorkbenchError ? signal.reason.message : remoteError(e, signal)
      )
    );
    return id;
  }
  generate(draft: AiImageDraft) {
    if ([...this.tasks.values()].some((t) => t.type === 'image'))
      throw new WorkbenchError('已有一张图片正在生成。');
    const model = draft.model;
    if (!model) throw new WorkbenchError('请选择图像模型。');
    const { provider, model: target } = this.profiles.resolve(
      model,
      'image',
      draft.references.length > 0
    );
    checkImageOptions(draft, provider.protocol);
    draft.references.forEach((id) => this.files.get(id));
    const controller = new AbortController(),
      signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]);
    const id = randomUUID();
    const job: AiCreation = {
      ...draft,
      model,
      id,
      modelName: target.name,
      providerName: provider.name,
      serviceUrl: provider.baseUrl,
      status: 'running',
      createdAt: this.now(),
    };
    this.repo.write([{ bucket: 'creations', id, value: job }]);
    const fail = (status: 'failed' | 'stopped', error: string) => {
      if (!this.tasks.delete(id)) return;
      const result = { ...job, status, error };
      try {
        this.repo.write([{ bucket: 'creations', id, value: result }]);
      } catch (e) {
        result.error = publicError(e);
        this.repo.creations.set(id, result);
      }
      this.change({ creation: result });
    };
    this.tasks.set(id, {
      type: 'image',
      topic: draft.topicId,
      cancel: () => {
        controller.abort();
        fail('stopped', '已停止接收。服务商仍可能完成任务并计费。');
      },
    });
    this.change({ creation: job });
    const execute = async () => {
      const remote = await this.profiles.remote(provider, signal);
      const inputs = await this.files.inputs(draft.references);
      signal.throwIfAborted();
      const output = await createImage(this.transport, remote, draft, inputs);
      signal.throwIfAborted();
      const asset = await this.files.stage({ name: 'AI-' + id.slice(0, 8), bytes: output.bytes });
      const result: AiCreation = { ...job, status: 'done', assetId: asset.id, usage: output.usage };
      try {
        signal.throwIfAborted();
        this.repo.write([
          { bucket: 'creations', id, value: result },
          { bucket: 'assets', id: asset.id, value: asset },
        ]);
      } catch (e) {
        await this.files.discard(asset.id);
        throw e;
      }
      this.tasks.delete(id);
      this.change({ creation: result, asset });
    };
    void execute().catch((e) => fail('failed', remoteError(e, signal)));
    return id;
  }
}
