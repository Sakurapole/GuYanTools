import type { AiModelRef, AiProvider, AiProviderEdit } from '@/contracts/ai_workbench';
import { availableModels, modelRefKey } from '@/shared/ai-workbench/models';
import type { Repository, Cipher } from './storage';
import { WorkbenchError } from './validation';
import type { Remote } from './http';

/** A credential is scoped to one provider, one protocol and the exact saved endpoint. */
export class Providers {
  private session = new Map<string, string>();
  private writing = false;
  constructor(
    private readonly repo: Repository,
    private readonly cipher: Cipher
  ) {}
  list(): AiProvider[] {
    return [...this.repo.providers.values()]
      .sort((a, b) => a.position - b.position)
      .map(({ position: _, ...p }) => ({
        ...p,
        credential: this.session.has(p.id)
          ? 'session'
          : this.repo.credentials.has(p.id)
            ? 'saved'
            : 'none',
      }));
  }
  private matches(p: AiProviderEdit) {
    const existing = this.repo.providers.get(p.id);
    return !!existing && existing.baseUrl === p.baseUrl && existing.protocol === p.protocol;
  }
  async save(inputs: AiProviderEdit[]) {
    if (this.writing) throw new WorkbenchError('配置正在保存，请稍后再试。');
    this.writing = true;
    try {
      const changes: Parameters<Repository['write']>[0] = [];
      const next = new Map(this.session);
      for (const p of this.repo.providers.values()) {
        if (inputs.some((s) => s.id === p.id)) continue;
        next.delete(p.id);
        changes.push({ bucket: 'providers', id: p.id }, { bucket: 'credentials', id: p.id });
      }
      for (const [position, input] of inputs.entries()) {
        const { key, ...record } = input;
        const id = input.id;
        changes.push({ bucket: 'providers', id, value: { ...record, position } });
        if (key === undefined && this.matches(input)) continue;
        next.delete(id);
        changes.push({ bucket: 'credentials', id });
        if (key) {
          if (await this.cipher.available()) {
            const ciphertext = (await this.cipher.seal(key)).toString('base64');
            changes.push({ bucket: 'credentials', id, value: { ciphertext } });
          } else next.set(id, key);
        }
      }
      this.repo.write(changes);
      this.session = next;
      return this.list();
    } finally {
      this.writing = false;
    }
  }
  resolve(ref: AiModelRef | undefined, capability: 'image' | 'chat', withImages: boolean) {
    const option = availableModels(this.list(), capability).find(
      (o) => o.value === modelRefKey(ref)
    );
    if (!option) throw new WorkbenchError('请选择已启用并配置密钥的模型。');
    if (
      withImages &&
      !option.model.capabilities.includes(capability === 'chat' ? 'vision' : 'edit')
    )
      throw new WorkbenchError('此模型不支持图片输入，请更换模型或移除图片。');
    return option;
  }
  async remote(p: AiProviderEdit, signal: AbortSignal): Promise<Remote> {
    let key = p.key;
    if (key === undefined && this.matches(p)) {
      key = this.session.get(p.id);
      const record = this.repo.credentials.get(p.id);
      if (!key && record) {
        try {
          key = await this.cipher.unseal(Buffer.from(record.ciphertext, 'base64'));
        } catch {
          throw new WorkbenchError('系统无法解密此密钥，请重新填写 API Key。');
        }
      }
    }
    if (!key) throw new WorkbenchError('请为当前协议与地址填写 API Key。');
    signal.throwIfAborted();
    return { protocol: p.protocol, baseUrl: p.baseUrl, key, signal };
  }
  clear() {
    this.session.clear();
  }
}
