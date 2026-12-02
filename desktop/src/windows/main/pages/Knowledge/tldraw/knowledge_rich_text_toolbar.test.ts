import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const appSource = readFileSync(
  resolve(process.cwd(), 'src/windows/main/pages/Knowledge/tldraw/KnowledgeTldrawApp.tsx'),
  'utf8'
);

describe('knowledge rich text right-dock toolbar', () => {
  it('shows rich text controls only for selected rich text shapes', () => {
    expect(appSource).toContain('selectedRichTextShape');
    expect(appSource).toContain('knowledge-tldraw-rich-text-dock');
    expect(appSource).toContain('selectedRichTextShape &&');
    expect(appSource).toContain('knowledge-tldraw-rich-text-dock--inactive');
  });

  it('exposes common formatting commands in the right dock', () => {
    for (const command of [
      'toggleBold',
      'toggleItalic',
      'toggleUnderline',
      'toggleStrike',
      'toggleBulletList',
      'toggleOrderedList',
      'setParagraph',
      'toggleHeading',
      'toggleBlockquote',
      'toggleCodeBlock',
      'setTextAlign',
      'setLink',
      'unsetLink',
      'undo',
      'redo',
      'clearNodes',
    ]) {
      expect(appSource).toContain(command);
    }
  });
});
