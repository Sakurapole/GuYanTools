import { describe, expect, it } from 'vitest';
import { containsDroppedFiles, getDroppedFilePaths } from './knowledge_file_drop';

describe('knowledge file drop', () => {
  it('extracts local Electron file paths and ignores browser-only files', () => {
    const dataTransfer = {
      files: [
        { name: 'a.md', path: 'C:\\docs\\a.md' },
        { name: 'b.png' },
        { name: 'c.pdf', path: '  D:\\docs\\c.pdf  ' },
      ],
    } as unknown as DataTransfer;
    expect(getDroppedFilePaths(dataTransfer)).toEqual(['C:\\docs\\a.md', 'D:\\docs\\c.pdf']);
  });

  it('detects file drags before file paths become readable at drop time', () => {
    const dataTransfer = { types: ['Files'], files: [] } as unknown as DataTransfer;
    expect(containsDroppedFiles(dataTransfer)).toBe(true);
  });
});
