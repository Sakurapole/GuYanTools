import type { AiAgent, AiMessage, AiModel, AiUsage } from '@/contracts/ai_workbench';
import { makeModel } from '@/shared/ai-workbench/models';
import {
  chunks,
  json,
  list,
  object,
  parseJson,
  request,
  string,
  usageOf,
  type Remote,
  type Transport,
} from './http';
import { WorkbenchError } from './validation';

const instructions: Record<AiAgent, string> = {
  general: '你是通用助手。准确回答用户的问题，按用户使用的语言回复。',
  visual:
    '你是视觉策划助手。与用户讨论构图、色彩和视觉表达；当用户要求创作图片时，把可直接生图的描述单独放在最后一个标记为 prompt 的 Markdown 代码块内，不要声称已生成图片。',
  writing: '你是写作助手。保留作者的意图和语气，帮助起草、组织和润色文字。',
  coding: '你是编程助手。提供清晰、可验证的解决方案，使用带语言标记的 Markdown 代码块。',
};
export interface InlineImage {
  mimeType: string;
  data: string;
}
export interface ChatInput {
  model: string;
  agent: AiAgent;
  messages: Pick<AiMessage, 'text' | 'role'>[];
  images: InlineImage[];
}
function chatRequest(protocol: Remote['protocol'], input: ChatInput) {
  const { model, agent, messages, images } = input;
  const system = instructions[agent],
    last = messages.length - 1;
  if (protocol === 'gemini') {
    const contents = messages.map((m, i) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [
        ...(m.text ? [{ text: m.text }] : []),
        ...(i === last ? images.map((inlineData) => ({ inlineData })) : []),
      ],
    }));
    return {
      path:
        'models/' +
        encodeURIComponent(model.replace(/^models\//, '')) +
        ':streamGenerateContent?alt=sse',
      body: { contents, systemInstruction: { parts: [{ text: system }] } },
    };
  }
  const turns = messages.map(({ role, text }, i) => {
    if (i !== last || !images.length) return { role, content: text };
    const chat = protocol === 'chat';
    const parts: Record<string, unknown>[] = text
      ? [{ type: chat ? 'text' : 'input_text', text }]
      : [];
    for (const image of images) {
      const url = 'data:' + image.mimeType + ';base64,' + image.data;
      parts.push(
        chat ? { type: 'image_url', image_url: { url } } : { type: 'input_image', image_url: url }
      );
    }
    return { role, content: parts };
  });
  return protocol === 'chat'
    ? {
        path: 'chat/completions',
        body: { model, stream: true, messages: [{ role: 'system', content: system }, ...turns] },
      }
    : {
        path: 'responses',
        body: { model, stream: true, store: false, instructions: system, input: turns },
      };
}

/** UTF-8 characters, CRLF and SSE frames can all cross the transport chunk boundary. */
export async function* frames(res: Response) {
  let pending = '',
    data: string[] = [];
  const decoder = new TextDecoder();
  function* lines(input: string) {
    pending += input;
    let end = 0;
    while ((end = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, end).replace(/\r$/, '');
      pending = pending.slice(end + 1);
      if (line === '') {
        if (data.length) yield data.join('\n');
        data = [];
      } else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
  }
  for await (const chunk of chunks(res, 32 * 1024 * 1024))
    yield* lines(decoder.decode(chunk, { stream: true }));
  yield* lines(decoder.decode() + '\n\n');
}
function messageText(obj: Record<string, unknown>) {
  if (
    obj.error ||
    obj.type === 'error' ||
    obj.type === 'response.failed' ||
    obj.type === 'response.incomplete' ||
    obj.status === 'failed' ||
    obj.status === 'incomplete'
  )
    throw new WorkbenchError('模型未完成回答，已保留收到的部分。');
  if (obj.type === 'response.output_text.delta' || obj.type === 'response.refusal.delta')
    return string(obj.delta);
  if (obj.type === 'response.completed') return '';
  const first = list(obj.choices)[0];
  if (first)
    return (
      string(object(first.delta ?? first.message).content) || string(object(first.delta).refusal)
    );
  const candidate = list(obj.candidates)[0];
  if (
    object(obj.promptFeedback).blockReason ||
    ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'RECITATION'].includes(
      string(candidate?.finishReason)
    )
  )
    throw new WorkbenchError('服务商未允许这次请求，请检查输入。');
  if (candidate)
    return list(object(candidate.content).parts)
      .filter((p) => !p.thought)
      .map((p) => string(p.text))
      .join('');
  return (
    string(obj.output_text) ||
    list(obj.output)
      .flatMap((o) => list(o.content))
      .map((p) => string(p.text) || string(p.refusal))
      .join('')
  );
}
export async function streamChat(
  transport: Transport,
  remote: Remote,
  input: ChatInput,
  append: (part: string) => void
): Promise<AiUsage | undefined> {
  const req = chatRequest(remote.protocol, input);
  const res = await request(transport, remote, req.path, req.body);
  let usage: AiUsage | undefined,
    got = false,
    done = false;
  const accept = (p: Record<string, unknown>) => {
    const completion = object(p.response);
    usage = usageOf(p) ?? usageOf(completion) ?? usage;
    const piece =
      messageText(p) || (!got && p.type === 'response.completed' ? messageText(completion) : '');
    if (piece) {
      got = true;
      append(piece);
    }
    if (
      p.type === 'response.completed' ||
      list(p.choices).some((c) => c.finish_reason) ||
      list(p.candidates).some((c) => c.finishReason)
    )
      done = true;
  };
  if (res.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    accept(await json(res));
    done = true;
  } else {
    for await (const packet of frames(res)) {
      remote.signal.throwIfAborted();
      if (packet.trim() === '[DONE]') {
        done = true;
        break;
      }
      accept(parseJson(packet));
      if (done && remote.protocol === 'openai') break;
    }
  }
  if (!got) throw new WorkbenchError('模型没有返回可显示的文字，请检查对话协议。');
  if (!done) throw new WorkbenchError('流式连接提前结束，已保留部分回答。');
  return usage;
}

export async function discoverModels(transport: Transport, remote: Remote): Promise<AiModel[]> {
  const gemini = remote.protocol === 'gemini';
  const models = new Map<string, AiModel>();
  let cursor = '';
  for (let page = 0; page < 10; page++) {
    const path =
      'models' +
      (gemini ? '?pageSize=100' + (cursor ? '&pageToken=' + encodeURIComponent(cursor) : '') : '');
    const result = await json(await request(transport, remote, path));
    const rows = gemini ? result.models : result.data;
    if (!Array.isArray(rows))
      throw new WorkbenchError('服务未返回模型列表。请检查协议，或手动添加模型。');
    for (const row of list(rows)) {
      const id = string(gemini ? row.name : row.id).replace(/^models\//, '');
      if (!/^[a-zA-Z0-9][\w./:@+-]{0,199}$/.test(id) || id.includes('..')) continue;
      const label = (string(row.displayName) || id).slice(0, 200);
      const image =
        remote.protocol === 'images' ||
        (remote.protocol !== 'chat' && /(?:^|[-/])image(?:-|$)|nano[-_ ]?banana/i.test(id));
      const model = image
        ? makeModel(
            id,
            label,
            'image',
            ...(/gpt-image|gemini.*image|nano-banana/.test(id) ? ['edit' as const] : [])
          )
        : makeModel(id, label, 'chat');
      model.enabled = false;
      models.set(id, model);
      if (models.size >= 1000) return [...models.values()];
    }
    cursor = string(result.nextPageToken);
    if (!gemini || !cursor) break;
  }
  return [...models.values()];
}
