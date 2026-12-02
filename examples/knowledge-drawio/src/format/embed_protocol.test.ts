import { describe, expect, it } from 'vitest';
import { decodeDataUri, decodeUtf8Base64, encodeUtf8Base64, parseEditorMessage, isEditorMessage } from './embed_protocol';

describe('Draw.io embed protocol helpers', () => {
  it('round-trips UTF-8 XML bytes through base64', () => {
    const xml = '<mxfile><diagram>知识库</diagram></mxfile>';
    expect(decodeUtf8Base64(encodeUtf8Base64(xml))).toBe(xml);
  });

  it('decodes export data URIs without corrupting UTF-8', () => {
    expect(decodeDataUri('data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent('<svg>图</svg>')))))
      .toBe('<svg>图</svg>');
  });

  it('parses only JSON editor messages and validates both origin and source', () => {
    const frame = {} as Window;
    expect(isEditorMessage({ origin: 'https://embed.diagrams.net', source: frame }, frame)).toBe(true);
    expect(isEditorMessage({ origin: 'https://evil.example', source: frame }, frame)).toBe(false);
    expect(isEditorMessage({ origin: 'https://embed.diagrams.net', source: {} }, frame)).toBe(false);
    expect(parseEditorMessage('{"event":"save","xml":"<mxfile/>"}')).toEqual({ event: 'save', xml: '<mxfile/>' });
    expect(parseEditorMessage('not-json')).toBeNull();
  });
});
