import { describe, expect, it } from 'vitest';
import {
  findTerminalPathLinks,
  resolveTerminalPath,
  terminalBufferLineIndex,
  terminalLinkRange,
} from './terminal-path-links';

describe('findTerminalPathLinks', () => {
  it('finds Windows, UNC, POSIX, and relative path output', () => {
    expect(
      findTerminalPathLinks(
        'saved C:\\Users\\laityh\\AppData\\a.db, //server/share/a.txt /var/log/app.log ./src/main.ts'
      ).map(({ path }) => path)
    ).toEqual([
      'C:\\Users\\laityh\\AppData\\a.db',
      '//server/share/a.txt',
      '/var/log/app.log',
      './src/main.ts',
    ]);
  });

  it('supports quoted paths containing spaces and removes sentence punctuation', () => {
    expect(findTerminalPathLinks('Created "C:\\Program Files\\App\\out.db" successfully.')).toEqual(
      [expect.objectContaining({ path: 'C:\\Program Files\\App\\out.db' })]
    );
  });

  it('does not classify URLs as local paths', () => {
    expect(findTerminalPathLinks('https://example.com/report.txt')).toEqual([]);
  });
});

describe('resolveTerminalPath', () => {
  it('resolves relative output against the local terminal working directory', () => {
    expect(resolveTerminalPath('../reports/result.txt', 'C:\\work\\app')).toBe(
      'C:\\work\\reports\\result.txt'
    );
    expect(resolveTerminalPath('./src/main.ts', '/home/user/project')).toBe(
      '/home/user/project/src/main.ts'
    );
  });

  it('preserves absolute paths and rejects relative paths without a working directory', () => {
    expect(resolveTerminalPath('D:\\data\\out.db', 'C:\\work')).toBe('D:\\data\\out.db');
    expect(resolveTerminalPath('result.txt')).toBeNull();
    expect(resolveTerminalPath('\\\\server\\share\\folder\\file.txt')).toBe(
      '\\\\server\\share\\folder\\file.txt'
    );
  });
});

describe('xterm path link line coordinates', () => {
  it('treats provider rows as one-based while buffer lines are zero-based', () => {
    const providerRow = 4;
    expect(terminalBufferLineIndex(providerRow)).toBe(3);
  });

  it('keeps the one-based row when creating an xterm link hit range', () => {
    expect(terminalLinkRange(4, 5, 12)).toEqual({
      start: { x: 6, y: 4 },
      end: { x: 12, y: 4 },
    });
  });
});
