import { describe, it, expect } from 'vitest';
import {
  matchesQuickLaunchRule as matches,
  validateQuickLaunchContributions as validate,
  validateQuickLaunchResults as results,
} from './quick_launch.js';
const command = { id: 'sample.search', title: 'Search' };
const entry = {
  id: 'search',
  title: 'Translate',
  commandId: command.id,
  match: { type: 'text' },
  dynamic: true,
};
const row = { id: 'r', title: 'Result', actions: [{ type: 'copy', label: 'Copy', text: 'Hello' }] };
describe('quick launch contributions', () => {
  it('accepts public and legacy commands and checks identities and rule fields', () => {
    validate(undefined);
    validate([entry], [command]);
    validate([entry], [{ ...command, visibility: 'public' }]);
    for (const entries of [
      [entry, entry],
      [{ ...entry, match: { type: 'file', extensions: ['../jpg'] } }],
      [{ ...entry, commandId: 'other' }],
      [{ ...entry, match: { type: 'text', sendOnType: true } }],
      [{ ...entry, icon: 'https://example.com' }],
      Array(33).fill(entry),
    ]) {
      expect(() => validate(entries, [command])).toThrow();
    }
    expect(() => validate([entry], [{ ...command, visibility: 'widget' }])).toThrow();
    expect(() => validate([entry], [{ ...command, resultType: 'string' }])).toThrow();
  });
  it('matches only the intended input kind and exact web host', () => {
    expect(matches({ type: 'text', prefix: 'Tr ' }, { type: 'text', text: 'tr 你好' })).toBe(true);
    expect(matches({ type: 'text' }, { type: 'text', text: 'x'.repeat(4097) })).toBe(false);
    const url = (text: string) =>
      matches({ type: 'url', hosts: ['example.org'] }, { type: 'url', text });
    expect(url('https://example.org/sample')).toBe(true);
    for (const text of [
      'https://example.org.other',
      'ftp://example.org',
      'https://user@example.org',
      'bad',
    ])
      expect(url(text)).toBe(false);
    expect(
      matches({ type: 'file', extensions: ['zip'] }, { type: 'file', name: 'A.ZIP', size: 32 })
    ).toBe(true);
    expect(matches({ type: 'file' }, { type: 'directory', name: 'A.ZIP' })).toBe(false);
    expect(matches({ type: 'directory' }, { type: 'directory', name: 'A' })).toBe(true);
    expect(
      matches({ type: 'window', titleIncludes: 'todo' }, { type: 'window', title: 'My Todo' })
    ).toBe(true);
    expect(
      matches(
        { type: 'image' },
        { type: 'image', name: 'a.png', mime: 'image/png', dataUrl: 'data:image/png;base64,AA==' }
      )
    ).toBe(true);
  });
  it('accepts bounded timestamp and color rules and rejects ambiguous regexes', () => {
    expect(
      matches({ type: 'regex', pattern: '^\\d{10,13}$' }, { type: 'text', text: '1670000000' })
    ).toBe(true);
    expect(
      matches({ type: 'regex', pattern: '^#[a-fA-F0-9]{6}$' }, { type: 'text', text: '#ff8a01' })
    ).toBe(true);
    for (const pattern of [
      '^(a+)+$',
      '^a*a*$',
      '^.*.*',
      '^a|b',
      '^x{10000}',
      '^([a])\\1',
      '(?=x)',
      '^[z-a]',
      'x'.repeat(100),
    ]) {
      expect(() =>
        validate([{ ...entry, match: { type: 'regex', pattern } }], [command])
      ).toThrow();
    }
  });
  it('bounds result size, actions and payloads and rejects privileged targets', () => {
    results([row]);
    for (const value of [
      [row, row],
      Array(21).fill(row),
      [{ ...row, actions: [] }],
      [{ ...row, actions: Array(7).fill(row.actions[0]) }],
      [{ ...row, preview: 'a'.repeat(4097) }],
      [{ ...row, actions: [{ type: 'open-path', path: 'x', label: 'Bad' }] }],
      [
        {
          ...row,
          actions: [{ type: 'command', commandId: 'run', label: 'Go', payload: { key: {} } }],
        },
      ],
    ])
      expect(() => results(value)).toThrow();
  });
});
