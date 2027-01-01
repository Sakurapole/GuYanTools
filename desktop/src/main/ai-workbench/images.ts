// Ported and reduced from CookSleep/gpt_image_playground (MIT). See THIRD_PARTY.md.
// This desktop adapter has no renderer fetches, CLI routing, automatic retries or provider storage.
import { AI_MAX_IMAGE_BYTES, type AiImageDraft, type AiUsage } from '@/contracts/ai_workbench';
import { imageControls } from '@/shared/ai-workbench/models';
import {
  json,
  list,
  object,
  readBytes,
  request,
  string,
  usageOf,
  type Remote,
  type Transport,
} from './http';
import { WorkbenchError } from './validation';

export interface ImageInput {
  mime: string;
  bytes: Buffer;
}
export interface ImageOutput {
  bytes: Buffer;
  usage?: AiUsage;
}

function decode(value: string): Buffer {
  const payload = value.replace(/^data:image\/(?:jpeg|png|webp);base64,/i, '').replace(/\s/g, '');
  if (
    !payload ||
    payload.length > Math.ceil((AI_MAX_IMAGE_BYTES * 4) / 3) + 4 ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(payload)
  )
    throw new WorkbenchError('图片数据不完整或超过大小限制。');
  const bytes = Buffer.from(payload, 'base64');
  if (!bytes.length || bytes.byteLength > AI_MAX_IMAGE_BYTES)
    throw new WorkbenchError('图片大小无效。');
  return bytes;
}
async function fetchResult(send: Transport, remote: Remote, src: string) {
  if (src.startsWith('data:image/')) return decode(src);
  const url = new URL(src);
  const same = url.origin === new URL(remote.baseUrl).origin;
  const officialBlob =
    new URL(remote.baseUrl).origin === 'https://api.openai.com' &&
    url.origin === 'https://oaidalleapiprodscus.blob.core.windows.net';
  if (url.username || url.password || (!same && !officialBlob))
    throw new WorkbenchError('服务返回了未授权的图片下载地址，请设置网关直接返回图片数据。');
  const response = await send(url.href, {
    method: 'GET',
    signal: remote.signal,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  });
  if (
    !response.ok ||
    !/^image\/(png|jpeg|webp)(;|$)/i.test(response.headers.get('content-type') || '')
  )
    throw new WorkbenchError('下载结果失败，请检查网关的图片输出格式。');
  return readBytes(response, AI_MAX_IMAGE_BYTES);
}
export function checkImageOptions(draft: AiImageDraft, protocol: Remote['protocol']) {
  const options = imageControls(protocol, draft.model?.modelId || '');
  if (!draft.prompt.trim()) throw new WorkbenchError('请先填写提示词。');
  if (!options.formats.includes(draft.format) || !options.qualities.includes(draft.quality))
    throw new WorkbenchError('当前模型不支持这些图像参数，请重新选择。');
}
export async function createImage(
  send: Transport,
  remote: Remote,
  draft: AiImageDraft,
  images: ImageInput[]
): Promise<ImageOutput> {
  checkImageOptions(draft, remote.protocol);
  if (!draft.model) throw new WorkbenchError('请选择图像模型。');
  const model = draft.model.modelId;
  const gemini = remote.protocol === 'gemini';
  let body: Record<string, unknown> | FormData;
  let path: string;
  if (gemini) {
    path = 'models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':generateContent';
    const parts = [
      { text: draft.prompt },
      ...images.map((i) => ({
        inlineData: { mimeType: i.mime, data: i.bytes.toString('base64') },
      })),
    ];
    body = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: draft.format, imageSize: draft.quality },
      },
    };
  } else {
    const fields = { model, prompt: draft.prompt, size: draft.format, quality: draft.quality };
    if (images.length) {
      path = 'images/edits';
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      images.forEach((file, i) =>
        form.append(
          images.length === 1 ? 'image' : 'image[]',
          new Blob([new Uint8Array(file.bytes)], { type: file.mime }),
          'input-' + i + '.' + file.mime.slice(6)
        )
      );
      body = form;
    } else {
      path = 'images/generations';
      body = fields;
    }
  }
  const result = await json(
    await request(send, remote, path, body),
    Math.ceil(AI_MAX_IMAGE_BYTES * 1.4) + 65536
  );
  const usage = usageOf(result);
  if (gemini) {
    const candidates = list(result.candidates);
    if (
      object(result.promptFeedback).blockReason ||
      candidates.some((c) =>
        ['SAFETY', 'IMAGE_SAFETY', 'PROHIBITED_CONTENT', 'IMAGE_PROHIBITED_CONTENT'].includes(
          string(c.finishReason)
        )
      )
    )
      throw new WorkbenchError('服务商拦截了图像请求，请检查图片或提示词。');
    for (const candidate of candidates) {
      for (const part of list(object(candidate.content).parts)) {
        if (part.thought) continue;
        const inline = object(part.inlineData ?? part.inline_data);
        if (string(inline.data) && string(inline.mimeType ?? inline.mime_type).startsWith('image/'))
          return { bytes: decode(string(inline.data)), usage };
      }
    }
  } else {
    const item = list(result.data)[0];
    if (string(item?.b64_json)) return { bytes: decode(string(item.b64_json)), usage };
    if (string(item?.url))
      return { bytes: await fetchResult(send, remote, string(item.url)), usage };
  }
  throw new WorkbenchError('服务没有返回图片。请确认模型支持生图，并检查提示词。');
}
