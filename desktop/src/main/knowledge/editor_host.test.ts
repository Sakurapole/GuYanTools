import { describe, expect, it } from 'vitest';
import { matchesKnowledgeEditorFormat } from './editor_host';

describe('matchesKnowledgeEditorFormat', () => {
  const format = {
    extensions: ['.drawio', '.xml'],
    mimeTypes: ['application/vnd.jgraph.mxfile'],
  };

  it('matches normalized extensions and MIME types', () => {
    expect(matchesKnowledgeEditorFormat(format, { extension: 'DRAWIO', mimeType: 'text/plain' })).toBe(true);
    expect(matchesKnowledgeEditorFormat(format, { extension: 'bin', mimeType: 'APPLICATION/VND.JGRAPH.MXFILE' })).toBe(true);
    expect(matchesKnowledgeEditorFormat(format, { extension: 'bin', mimeType: 'text/plain' })).toBe(false);
  });
});
