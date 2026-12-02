export type DrawioMessage = {
  event?: string;
  action?: string;
  xml?: string;
  data?: string;
  format?: string;
  message?: string;
};

export const DRAWIO_EMBED_ORIGIN = 'https://embed.diagrams.net';

export function encodeUtf8Base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function decodeUtf8Base64(value: string): string {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function decodeDataUri(value: string): string {
  const comma = value.indexOf(',');
  if (comma < 0 || !value.startsWith('data:')) throw new Error('DRAWIO_EXPORT_DATA_INVALID');
  const metadata = value.slice(0, comma);
  const data = value.slice(comma + 1);
  if (/;base64/i.test(metadata)) return decodeUtf8Base64(data);
  return decodeURIComponent(data);
}

export function parseEditorMessage(value: unknown): DrawioMessage | null {
  if (typeof value !== 'string') return null;
  try {
    const message = JSON.parse(value) as DrawioMessage;
    return message && typeof message === 'object' ? message : null;
  } catch {
    return null;
  }
}

export function isEditorMessage(
  event: Pick<MessageEvent, 'origin' | 'source'>,
  frame: Window | null
): boolean {
  return Boolean(frame && event.origin === DRAWIO_EMBED_ORIGIN && event.source === frame);
}
