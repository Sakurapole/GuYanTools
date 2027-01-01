import type { AiProvider, AiUsage } from '@/contracts/ai_workbench';
import { WorkbenchError } from './validation';

export type Remote = Pick<AiProvider, 'baseUrl' | 'protocol'> & {
  key: string;
  signal: AbortSignal;
};
export type Transport = (input: string, init: RequestInit) => Promise<Response>;
export const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
export const list = (value: unknown) => (Array.isArray(value) ? value.map(object) : []);
export const string = (value: unknown) => (typeof value === 'string' ? value : '');
export function usageOf(data: Record<string, unknown>): AiUsage | undefined {
  const v = object(data.usage ?? data.usageMetadata);
  const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : undefined);
  const inputTokens = num(v.input_tokens ?? v.prompt_tokens ?? v.promptTokenCount),
    outputTokens = num(v.output_tokens ?? v.completion_tokens ?? v.candidatesTokenCount),
    totalTokens = num(v.total_tokens ?? v.totalTokenCount);
  if (inputTokens == null && outputTokens == null && totalTokens == null) return;
  return { inputTokens, outputTokens, totalTokens };
}
function errorForStatus(status: number) {
  const advice: Record<number, string> = {
    400: '请求参数不受支持，请检查模型、图片和输出规格。',
    401: '密钥无效或已失效，请检查 API Key。',
    402: '账户额度不足，请检查服务商账单。',
    403: '当前密钥无权使用该服务或模型。',
    404: '未找到模型或接口，请检查模型 ID、协议和服务地址。',
    413: '请求内容太大，请减少图片或缩短提示词。',
    422: '服务商不接受当前参数，请调整后重试。',
    429: '服务商限流或额度不足，请稍后手动重试。',
  };
  return new WorkbenchError(
    'HTTP ' + status + ' · ' + (advice[status] || '服务未完成请求。重新提交前请确认用量。')
  );
}
export function apiRoot(remote: Pick<AiProvider, 'protocol' | 'baseUrl'>) {
  const version = remote.protocol === 'gemini' ? 'v1beta' : 'v1';
  const url = new URL(remote.baseUrl);
  return url.pathname === '/' ? url.origin + '/' + version : remote.baseUrl;
}
export async function request(
  send: Transport,
  remote: Remote,
  path: string,
  body?: Record<string, unknown> | FormData
) {
  const headers: Record<string, string> =
    remote.protocol === 'gemini'
      ? { 'x-goog-api-key': remote.key }
      : { Authorization: 'Bearer ' + remote.key };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await send(apiRoot(remote) + '/' + path, {
    method: body ? 'POST' : 'GET',
    body: payload,
    headers,
    signal: remote.signal,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  });
  if (!res.ok) {
    await res.body?.cancel().catch((): void => {});
    throw errorForStatus(res.status);
  }
  return res;
}
export async function* chunks(response: Response, limit: number) {
  const tooLarge = () => new WorkbenchError('服务返回内容超过安全大小限制。');
  if (!response.body) throw new WorkbenchError('服务没有返回内容。');
  const reader = response.body.getReader();
  let size = 0;
  try {
    if (Number(response.headers.get('content-length')) > limit) throw tooLarge();
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      size += value.byteLength;
      if (size > limit) throw tooLarge();
      yield value;
    }
  } finally {
    await reader.cancel().catch((): void => {});
    reader.releaseLock();
  }
}
export async function readBytes(res: Response, limit: number) {
  const data: Uint8Array[] = [];
  for await (const part of chunks(res, limit)) data.push(part);
  return Buffer.concat(data);
}
export function parseJson(text: string) {
  try {
    return object(JSON.parse(text));
  } catch {
    throw new WorkbenchError('返回格式异常，请检查 API 协议或网关地址。');
  }
}
export async function json(res: Response, limit = 5 * 1024 * 1024) {
  return parseJson((await readBytes(res, limit)).toString('utf8'));
}
export function remoteError(e: unknown, signal: AbortSignal): string {
  if (signal.aborted)
    return signal.reason?.name === 'TimeoutError'
      ? '等待服务超时，结果未确认。重新提交前请核对用量。'
      : '已停止接收，云端可能仍在处理。';
  if (e instanceof WorkbenchError) return e.message;
  return '网络请求中断或服务不可用。重新提交前请确认本次是否已计费。';
}
