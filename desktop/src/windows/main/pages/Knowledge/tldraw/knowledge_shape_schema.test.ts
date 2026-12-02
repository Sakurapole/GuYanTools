import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/knowledge_content_shapes.tsx'),
  'utf8'
);

describe('knowledge tldraw shape schema', () => {
  it('keeps background and label colors separate from tldraw color styles', () => {
    expect(source).not.toContain('backgroundColor: DefaultColorStyle');
    expect(source).not.toContain('labelColor: DefaultColorStyle');
    expect(source).toContain('backgroundColor: T.string');
    expect(source).toContain('labelColor: T.string');
  });

  it('accepts arbitrary HEX strings for custom shape border and label colors', () => {
    expect(source.match(/color: T\.string/g)).toHaveLength(2);
    expect(source).toContain('backgroundColor: T.string');
    expect(source).toContain('labelColor: T.string');
    expect(source).not.toContain('KnowledgeBackgroundColorStyle');
    expect(source).not.toContain('KnowledgeLabelColorStyle');
  });
});
