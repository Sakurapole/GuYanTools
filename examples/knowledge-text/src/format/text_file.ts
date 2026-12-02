const textExtensions = new Set([
  '.txt', '.md', '.markdown', '.csv', '.json', '.yaml', '.yml', '.toml', '.ini', '.log',
  '.html', '.htm', '.css', '.scss', '.less', '.js', '.jsx', '.ts', '.tsx', '.vue', '.svelte',
  '.py', '.rs', '.java', '.go', '.c', '.h', '.cpp', '.hpp', '.sql', '.sh', '.bat', '.ps1', '.conf',
]);

export function isSupportedTextFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return [...textExtensions].some((extension) => lower.endsWith(extension));
}

export function decodeUtf8Base64(value: string): string {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
}

export function encodeUtf8Base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function getFileExtension(fileName: string): string {
  const name = fileName.split(/[\\/]/).pop() ?? '';
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(index).toLowerCase() : '';
}
