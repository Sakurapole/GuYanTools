import { describe, expect, it } from 'vitest';
import { decodeUtf8Base64, encodeUtf8Base64, getFileExtension, isSupportedTextFileName } from './text_file';

describe('knowledge text file formats', () => {
  it('supports common text and source file extensions only', () => {
    expect(isSupportedTextFileName('settings.json')).toBe(true);
    expect(isSupportedTextFileName('src/main.ts')).toBe(true);
    expect(isSupportedTextFileName('diagram.drawio')).toBe(false);
    expect(isSupportedTextFileName('image.png')).toBe(false);
  });

  it('preserves UTF-8 contents and reports the filename suffix', () => {
    const text = '# 配置\nname = "知识库"';
    expect(decodeUtf8Base64(encodeUtf8Base64(text))).toBe(text);
    expect(getFileExtension('src/配置.toml')).toBe('.toml');
    expect(getFileExtension('.gitignore')).toBe('');
  });
});
