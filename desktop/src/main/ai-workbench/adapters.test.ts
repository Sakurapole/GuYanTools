import { describe, it, expect } from 'vitest';
import { discoverModels, streamChat, type ChatInput } from './chat';
import { createImage } from './images';
import { endpoint, servicesSchema, postSchema } from './validation';
import type { Remote, Transport } from './http';
import {
  defaultProviders,
  normalizeImageDraft,
  availableModels,
  modelRefKey,
} from '@/shared/ai-workbench/models';
import type { AiImageDraft, AiProtocol } from '@/contracts/ai_workbench';

function route(protocol: AiProtocol): Remote {
  return {
    protocol,
    baseUrl: 'https://provider.example',
    key: 'fake-key',
    signal: new AbortController().signal,
  };
}
const input: ChatInput = {
  agent: 'general',
  model: 'model-1',
  messages: [{ role: 'user', text: '你好' }],
  images: [{ mimeType: 'image/png', data: 'AQID' }],
};
function stream(lines: string[]) {
  const bytes = new TextEncoder().encode(lines.join('\r\n\r\n'));
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const v of bytes) controller.enqueue(new Uint8Array([v]));
        controller.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } }
  );
}
const draft: AiImageDraft = {
  model: { providerId: 'openai', modelId: 'gpt-image-2.6-flare' },
  prompt: '山湖',
  references: [],
  format: '1536x1024',
  quality: 'medium',
};
const refImage = { mime: 'image/png', bytes: Buffer.from([1, 2, 3]) };

describe('AI Workbench endpoint and capabilities', () => {
  it('keeps the endpoint explicit and permits only secure or loopback URLs', () => {
    expect(endpoint('https://example.org/api/v1/')).toBe('https://example.org/api/v1');
    expect(endpoint('http://127.0.0.1:3900')).toBe('http://127.0.0.1:3900');
    for (const bad of [
      'file:///x',
      'http://provider.example',
      'https://foo@provider.example',
      'https://provider.example?key=x',
      'http://127.0.0.1.example',
    ])
      expect(() => endpoint(bad)).toThrow();
    expect(() =>
      servicesSchema.parse([{ ...defaultProviders()[0], credential: 'saved' }])
    ).toThrow();
    expect(() =>
      postSchema.parse({ model: { providerId: 'a', modelId: 'x' }, topic: {} })
    ).toThrow();
  });
  it('normalizes parameters per provider without conflating duplicate model ids', () => {
    const [a, b] = defaultProviders();
    a.credential = b.credential = 'saved';
    expect(availableModels([a, b], 'chat')).toHaveLength(2);
    const item = b.models[1];
    expect(normalizeImageDraft(draft, b, item)).toMatchObject({ format: '16:9', quality: '2K' });
    expect(modelRefKey({ providerId: 'a', modelId: 'same' })).not.toBe(
      modelRefKey({ providerId: 'b', modelId: 'same' })
    );
    expect(availableModels([{ ...a, enabled: false }], 'image')).toEqual([]);
  });
  it('lists Google models with pagination and leaves new capabilities disabled', async () => {
    const calls: string[] = [];
    const items = await discoverModels(async (url, init) => {
      calls.push(url);
      expect(init.headers).toEqual({ 'x-goog-api-key': 'fake-key' });
      return Response.json(
        calls.length === 1
          ? { models: [{ name: 'models/gemini-nano-banana-3' }], nextPageToken: 'a/?' }
          : { models: [{ name: 'models/gemini-chat' }] }
      );
    }, route('gemini'));
    expect(calls[1]).toContain('pageToken=a%2F%3F');
    expect(items[0]).toMatchObject({
      id: 'gemini-nano-banana-3',
      capabilities: ['image', 'edit'],
      enabled: false,
    });
    expect(items[1].enabled).toBe(false);
  });
});
describe('stream adapters', () => {
  it('reads split UTF-8 responses frames without duplicating final output', async () => {
    let actual = '';
    const usage = await streamChat(
      async (url, init) => {
        expect(url).toBe('https://provider.example/v1/responses');
        expect(init.redirect).toBe('error');
        const body = JSON.parse(String(init.body));
        expect(body.store).toBe(false);
        expect(body.input[0].content[1].type).toBe('input_image');
        return stream([
          ': keep alive',
          'event: response.output_text.delta\r\ndata: {"type":"response.output_text.delta","delta":"云"}',
          'data: {"type":"response.output_text.delta","delta":"海"}',
          'data: {"type":"response.completed","response":{"output_text":"云海","usage":{"total_tokens":7}}}',
        ]);
      },
      route('openai'),
      input,
      (t) => {
        actual += t;
      }
    );
    expect(actual).toBe('云海');
    expect(usage?.totalTokens).toBe(7);
  });
  it('reads Chat Completions delta, handles an unterminated last line and rejects a truncated stream', async () => {
    let text = '';
    await streamChat(
      async (url, init) => {
        expect(url).toMatch(/v1\/chat\/completions$/);
        expect(JSON.parse(String(init.body)).messages[1].content[1].image_url.url).toContain(
          'data:image/png'
        );
        return stream(['data: {"choices":[{"delta":{"content":"OK"}}]}', 'data: [DONE]']);
      },
      route('chat'),
      input,
      (v) => {
        text += v;
      }
    );
    expect(text).toBe('OK');
    await expect(
      streamChat(
        async () => stream(['data: {"choices":[{"delta":{"content":"partial"}}]}']),
        route('chat'),
        input,
        () => {}
      )
    ).rejects.toThrow('提前结束');
  });
  it('drops thought parts and handles blocked Gemini replies', async () => {
    let text = '';
    await streamChat(
      async (url, init) => {
        expect(url).toContain('v1beta/models/model-1:streamGenerateContent?alt=sse');
        expect(JSON.parse(String(init.body)).contents[0].parts[1].inlineData.data).toBe('AQID');
        return stream([
          'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"hidden"},{"text":"输出"}]},"finishReason":"STOP"}]}',
        ]);
      },
      route('gemini'),
      input,
      (t) => {
        text += t;
      }
    );
    expect(text).toBe('输出');
    await expect(
      streamChat(
        async () => Response.json({ promptFeedback: { blockReason: 'SAFETY' } }),
        route('gemini'),
        input,
        () => {}
      )
    ).rejects.toThrow('未允许');
  });
  it('does not copy raw errors or secrets across boundaries', async () => {
    await expect(
      streamChat(
        async () => new Response('fake-key', { status: 401 }),
        route('chat'),
        input,
        () => {}
      )
    ).rejects.toThrow(/^HTTP 401[^]*API Key。$/);
  });
});
describe('image adapters', () => {
  it('uses JSON for OpenAI generation and multipart for reference edits', async () => {
    const send: Transport = async (url, init) => {
      if (url.endsWith('/edits')) {
        const f = init.body as FormData;
        expect(f.get('image')).toBeInstanceOf(Blob);
        expect(f.get('model')).toBe(draft.model?.modelId);
        expect(f.get('quality')).toBe('medium');
        expect(init.headers).not.toHaveProperty('Content-Type');
      } else {
        expect(url).toBe('https://provider.example/v1/images/generations');
        expect(JSON.parse(String(init.body))).toEqual({
          model: draft.model?.modelId,
          size: '1536x1024',
          quality: 'medium',
          prompt: '山湖',
        });
      }
      return Response.json({ data: [{ b64_json: 'AQID' }] });
    };
    for (const refs of [[], [refImage]])
      expect((await createImage(send, route('openai'), draft, refs)).bytes).toEqual(refImage.bytes);
  });
  it('keeps Gemini ratios, sends only provided references, skips thoughts and reports no-image', async () => {
    const d = {
      ...draft,
      model: { providerId: 'g', modelId: 'gemini-nano-banana-3' },
      quality: '8K',
      format: '16:9',
    };
    for (const images of [[], [refImage]]) {
      const result = await createImage(
        async (url, init) => {
          expect(url).toContain('v1beta/models/gemini-nano-banana-3:generateContent');
          const body = JSON.parse(String(init.body));
          expect(body.contents[0].parts).toHaveLength(1 + images.length);
          expect(body.generationConfig.imageConfig).toEqual({
            aspectRatio: '16:9',
            imageSize: '8K',
          });
          return Response.json({
            candidates: [
              {
                content: {
                  parts: [
                    { thought: true, inlineData: { mimeType: 'image/png', data: 'AQ==' } },
                    { inline_data: { mime_type: 'image/png', data: 'AQID' } },
                  ],
                },
              },
            ],
          });
        },
        route('gemini'),
        d,
        images
      );
      expect(result.bytes).toEqual(refImage.bytes);
    }
    await expect(
      createImage(async () => Response.json({ candidates: [] }), route('gemini'), d, [])
    ).rejects.toThrow('没有返回图片');
  });
  it('only downloads approved results and never forwards an authorization header', async () => {
    let calls = 0;
    const send: Transport = async (url, init) => {
      calls++;
      if (calls === 1)
        return Response.json({ data: [{ url: 'https://provider.example/files/a' }] });
      expect(init.headers).toBeUndefined();
      return new Response('out', { headers: { 'Content-Type': 'image/png' } });
    };
    expect((await createImage(send, route('images'), draft, [])).bytes.toString()).toBe('out');
    await expect(
      createImage(
        async () => Response.json({ data: [{ url: 'https://untrusted.example/file' }] }),
        route('images'),
        draft,
        []
      )
    ).rejects.toThrow('未授权');
  });
});
