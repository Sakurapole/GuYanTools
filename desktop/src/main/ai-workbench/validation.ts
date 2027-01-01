import { z } from 'zod';
import {
  AI_MAX_IMAGE_BYTES,
  AI_MAX_REFERENCES,
  AI_PROMPT_LIMIT,
  AI_TEXT_LIMIT,
} from '@/contracts/ai_workbench';
import { permits } from '@/shared/ai-workbench/models';

/** Only these messages and validation failures may cross the API boundary. */
export class WorkbenchError extends Error {}
export function publicError(error: unknown) {
  if (error instanceof WorkbenchError) return error.message;
  if (error instanceof z.ZodError) return '提交的数据无效，请检查长度、模型及附件后再试。';
  return '操作未完成，请检查本地存储空间与工作台配置。';
}
export function endpoint(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new WorkbenchError('请填写完整的服务地址。');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if (
    (parsed.protocol !== 'https:' && !(loopback && parsed.protocol === 'http:')) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new WorkbenchError(
      '请使用不包含账号、查询参数或片段的 HTTPS 地址。本机回环地址可使用 HTTP。'
    );
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}
export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);
const modelId = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9][\w./:@+-]*$/)
  .refine((id) => !id.includes('..'));
const modelRef = z.object({ providerId: identifier, modelId }).strict();
const unique = (ids: string[]) => new Set(ids).size === ids.length;
const imageIds = z.array(identifier).max(AI_MAX_REFERENCES).refine(unique);
export const topicSchema = z
  .object({
    id: identifier,
    title: z.string().trim().min(1).max(128),
    agent: z.enum(['general', 'visual', 'coding', 'writing']),
    pinned: z.boolean(),
    draft: z.string().max(AI_TEXT_LIMIT),
    attachments: imageIds,
    model: modelRef.optional(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export const postSchema = z
  .object({ topic: topicSchema, model: modelRef, retry: identifier.optional() })
  .strict();
export const imageDraftSchema = z
  .object({
    topicId: identifier.optional(),
    model: modelRef.optional(),
    prompt: z.string().max(AI_PROMPT_LIMIT),
    references: imageIds,
    format: z.string().max(32),
    quality: z.string().max(32),
  })
  .strict();
export const prefsSchema = z
  .object({
    id: z.literal('workspace'),
    topicId: identifier.optional(),
    studio: imageDraftSchema,
    activeCreationId: identifier.optional(),
  })
  .strict();
const model = z
  .object({
    id: modelId,
    name: z.string().trim().min(1).max(200),
    enabled: z.boolean(),
    capabilities: z
      .array(z.enum(['chat', 'vision', 'image', 'edit']))
      .min(1)
      .max(4)
      .refine(unique),
  })
  .strict();
export const serviceSchema = z
  .object({
    id: identifier,
    name: z.string().trim().min(1).max(80),
    baseUrl: z.string().max(2048),
    protocol: z.enum(['openai', 'gemini', 'chat', 'images']),
    enabled: z.boolean(),
    models: z.array(model).max(1250),
    key: z
      .string()
      .trim()
      .max(8192)
      .regex(/^[\x21-\x7e]+$/)
      .nullable()
      .optional(),
  })
  .strict()
  .transform((s) => ({ ...s, baseUrl: endpoint(s.baseUrl) }))
  .refine(
    (s) =>
      unique(s.models.map((m) => m.id)) &&
      s.models.every(
        (m) =>
          m.capabilities.every((c) => permits(s.protocol, c)) &&
          (!m.capabilities.includes('edit') || m.capabilities.includes('image')) &&
          (!m.capabilities.includes('vision') || m.capabilities.includes('chat'))
      )
  );
export const servicesSchema = z
  .array(serviceSchema)
  .max(48)
  .refine((rows) => unique(rows.map((s) => s.id)));
export const importSchema = z
  .object({
    name: z.string().max(255),
    bytes: z
      .instanceof(Uint8Array)
      .refine((b) => b.byteLength > 0 && b.byteLength <= AI_MAX_IMAGE_BYTES),
  })
  .strict();
