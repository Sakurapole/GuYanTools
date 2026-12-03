import type {
  NativeRuntimeErrorPayload,
  NativeRuntimeMessage,
  NativeRuntimeMessageType,
  NATIVE_RUNTIME_PROTOCOL_VERSION,
} from '@/contracts/native_runtime';

export const MAX_NATIVE_RUNTIME_MESSAGE_BYTES = 1024 * 1024;
const MESSAGE_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,200}$/;
const CHANNEL_PATTERN = /^[a-z][a-z0-9._:-]{0,200}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function invalid(message: string): never {
  throw new Error(`NATIVE_RUNTIME_MESSAGE_INVALID: ${message}`);
}

function validateError(value: unknown): value is NativeRuntimeErrorPayload {
  if (!isRecord(value)) return false;
  return (
    typeof value.code === 'string' &&
    /^[A-Z][A-Z0-9_.-]{1,100}$/.test(value.code) &&
    typeof value.message === 'string' &&
    value.message.length <= 1000 &&
    typeof value.retryable === 'boolean'
  );
}

function validateMessage(value: unknown): NativeRuntimeMessage {
  if (!isRecord(value)) invalid('message must be an object');
  if (value.version !== 1) throw new Error('NATIVE_RUNTIME_PROTOCOL_VERSION_UNSUPPORTED');
  const type = value.type;
  if (!['request', 'response', 'event', 'cancel', 'ping', 'pong'].includes(String(type))) {
    invalid('unknown message type');
  }
  if (value.id !== undefined && (typeof value.id !== 'string' || !MESSAGE_ID_PATTERN.test(value.id))) {
    invalid('invalid message id');
  }
  if (
    value.channel !== undefined &&
    (typeof value.channel !== 'string' || !CHANNEL_PATTERN.test(value.channel))
  ) {
    invalid('invalid channel');
  }
  if (
    value.sequence !== undefined &&
    (typeof value.sequence !== 'number' || !Number.isSafeInteger(value.sequence) || value.sequence < 0)
  ) {
    invalid('invalid sequence');
  }
  if (['request', 'response', 'cancel'].includes(String(type)) && typeof value.id !== 'string') {
    invalid(`${String(type)} requires id`);
  }
  if (['request', 'event', 'cancel'].includes(String(type)) && typeof value.channel !== 'string') {
    invalid(`${String(type)} requires channel`);
  }
  if (type === 'response' && typeof value.ok !== 'boolean') invalid('response requires ok');
  if (value.error !== undefined && !validateError(value.error)) invalid('invalid error payload');
  return value as unknown as NativeRuntimeMessage;
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).byteLength;
}

export function encodeNativeRuntimeMessage(message: NativeRuntimeMessage): string {
  const validated = validateMessage(message);
  const encoded = JSON.stringify(validated);
  if (!encoded || byteLength(encoded) > MAX_NATIVE_RUNTIME_MESSAGE_BYTES) {
    throw new Error('NATIVE_RUNTIME_MESSAGE_TOO_LARGE');
  }
  return encoded;
}

export function decodeNativeRuntimeMessage(input: string | Uint8Array): NativeRuntimeMessage {
  const encoded = typeof input === 'string' ? input : new TextDecoder().decode(input);
  if (byteLength(encoded) > MAX_NATIVE_RUNTIME_MESSAGE_BYTES) {
    throw new Error('NATIVE_RUNTIME_MESSAGE_TOO_LARGE');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(encoded);
  } catch {
    invalid('invalid JSON');
  }
  return validateMessage(parsed);
}

export function createNativeRuntimeError(
  code: string,
  message: string,
  retryable = false
): NativeRuntimeErrorPayload {
  return { code, message, retryable };
}

export function isNativeRuntimeMessageType(value: unknown): value is NativeRuntimeMessageType {
  return ['request', 'response', 'event', 'cancel', 'ping', 'pong'].includes(String(value));
}
