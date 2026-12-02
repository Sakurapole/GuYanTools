import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { previewKnowledgeFile } from './text_extractor';

describe('previewKnowledgeFile', () => {
  let tempDirectory: string;

  beforeEach(async () => {
    tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'knowledge-preview-'));
  });

  afterEach(async () => {
    await fs.rm(tempDirectory, { recursive: true, force: true });
  });

  it('preserves the original Markdown source for renderer-side formatting', async () => {
    const filePath = path.join(tempDirectory, 'notes.md');
    const source = '# Heading\n\n**bold** and <em>literal HTML</em>\n';
    await fs.writeFile(filePath, `\uFEFF${source}`, 'utf8');

    await expect(previewKnowledgeFile(filePath, '.md', 'text/markdown')).resolves.toEqual({
      kind: 'text',
      text: source,
    });
  });

  it('dispatches PDF and image files to original-file rendering', async () => {
    const pdfPath = path.join(tempDirectory, 'document.pdf');
    const imagePath = path.join(tempDirectory, 'image.png');
    await fs.writeFile(pdfPath, '%PDF-1.7');
    await fs.writeFile(imagePath, Buffer.from([137, 80, 78, 71]));

    await expect(previewKnowledgeFile(pdfPath, '.pdf', 'application/pdf')).resolves.toEqual({
      kind: 'pdf',
    });
    await expect(previewKnowledgeFile(imagePath, '.png', 'image/png')).resolves.toEqual({
      kind: 'image',
    });
  });

  it('reports malformed Office files as unsupported previews', async () => {
    const filePath = path.join(tempDirectory, 'broken.docx');
    await fs.writeFile(filePath, 'not a zip archive');

    await expect(
      previewKnowledgeFile(
        filePath,
        '.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      )
    ).resolves.toEqual({
      kind: 'unsupported',
      error: '未找到 ZIP 中央目录',
    });
  });
});
