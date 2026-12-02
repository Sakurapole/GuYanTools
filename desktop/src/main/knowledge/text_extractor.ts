import * as fs from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import type { KnowledgeOriginalFilePreview } from '@/contracts/knowledge';

export interface KnowledgeDocumentPreviewSection {
  index: number;
  label: string;
  text: string;
}

export interface KnowledgeDocumentPreviewSlide {
  index: number;
  title: string;
  text: string;
}

export interface KnowledgeDocumentPreviewSheet {
  index: number;
  name: string;
  rows: string[][];
  text: string;
}

interface ZipEntry {
  name: string;
  compressionMethod: number;
  data: Buffer;
}

interface DocxPreview {
  sections: KnowledgeDocumentPreviewSection[];
}

interface PptxPreview {
  slides: KnowledgeDocumentPreviewSlide[];
}

interface XlsxPreview {
  sheets: KnowledgeDocumentPreviewSheet[];
}

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.csv',
  '.json',
  '.xml',
  '.html',
  '.htm',
  '.log',
  '.css',
  '.scss',
  '.less',
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.vue',
  '.svelte',
  '.py',
  '.rs',
  '.java',
  '.go',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.sql',
  '.sh',
  '.bat',
  '.ps1',
  '.xml',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.conf',
]);

const MAX_PREVIEW_TEXT_LENGTH = 24000;
const MAX_PREVIEW_ROWS_PER_SHEET = 80;
const MAX_PREVIEW_COLUMNS = 24;

export function isDirectTextKnowledgeFile(extension: string, mimeType: string): boolean {
  return TEXT_EXTENSIONS.has(extension.toLowerCase()) || mimeType.toLowerCase().startsWith('text/');
}

export async function previewKnowledgeFile(
  filePath: string,
  extension: string,
  mimeType: string
): Promise<KnowledgeOriginalFilePreview> {
  const normalizedExtension = extension.toLowerCase();
  try {
    if (isDirectTextKnowledgeFile(normalizedExtension, mimeType)) {
      return { kind: 'text', text: (await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/u, '') };
    }
    if (normalizedExtension === '.docx') {
      const preview = extractDocx(await readZipEntries(filePath));
      return { kind: 'docx', sections: preview.sections };
    }
    if (normalizedExtension === '.pptx') {
      const preview = extractPptx(await readZipEntries(filePath));
      return { kind: 'slides', slides: preview.slides };
    }
    if (normalizedExtension === '.xlsx') {
      const preview = extractXlsx(await readZipEntries(filePath));
      return { kind: 'sheets', sheets: preview.sheets };
    }
    if (normalizedExtension === '.pdf' || mimeType === 'application/pdf') {
      return { kind: 'pdf' };
    }
    if (
      mimeType.startsWith('image/') ||
      ['.svg', '.webp', '.png', '.jpg', '.jpeg', '.gif'].includes(normalizedExtension)
    ) {
      return { kind: 'image' };
    }
    return { kind: 'unsupported' };
  } catch (error) {
    return { kind: 'unsupported', error: error instanceof Error ? error.message : String(error) };
  }
}

async function readZipEntries(filePath: string) {
  const buffer = await fs.readFile(filePath);
  const eocdOffset = findEndOfCentralDirectory(buffer);
  if (eocdOffset < 0) {
    throw new Error('未找到 ZIP 中央目录');
  }

  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirectoryOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries: ZipEntry[] = [];
  let cursor = centralDirectoryOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + fileNameLength).toString('utf8');

    const localFileNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localFileNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    const data = decompressZipEntry(compressed, compressionMethod);

    entries.push({ name, compressionMethod, data });
    cursor += 46 + fileNameLength + extraLength + commentLength;
  }

  return entries;
}

function findEndOfCentralDirectory(buffer: Buffer) {
  const minOffset = Math.max(0, buffer.length - 0xffff - 22);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      return offset;
    }
  }
  return -1;
}

function decompressZipEntry(data: Buffer, method: number) {
  if (method === 0) return Buffer.from(data);
  if (method === 8) return inflateRawSync(data);
  return Buffer.alloc(0);
}

function extractDocx(entries: ZipEntry[]): DocxPreview {
  const targets = entries
    .filter(
      (entry) =>
        entry.name === 'word/document.xml' || /^word\/(header|footer)\d+\.xml$/u.test(entry.name)
    )
    .sort((left, right) => left.name.localeCompare(right.name));
  const sections = targets
    .map((entry, index) => ({
      index: index + 1,
      label: entry.name === 'word/document.xml' ? '正文' : entry.name.replace(/^word\//u, ''),
      text: limitPreviewText(normalizeWhitespace(extractXmlText(entry.data.toString('utf8')))),
    }))
    .filter((section) => section.text);
  return { sections };
}

function extractPptx(entries: ZipEntry[]): PptxPreview {
  const targets = entries
    .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/u.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }));
  const slides = targets
    .map((entry, index) => {
      const text = normalizeWhitespace(extractXmlText(entry.data.toString('utf8')));
      return {
        index: index + 1,
        title: firstPreviewLine(text) || `Slide ${index + 1}`,
        text: limitPreviewText(text),
      };
    })
    .filter((slide) => slide.text);
  return { slides };
}

function extractXlsx(entries: ZipEntry[]): XlsxPreview {
  const sharedStrings = entries.find((entry) => entry.name === 'xl/sharedStrings.xml');
  const sharedStringValues = sharedStrings
    ? extractSharedStrings(sharedStrings.data.toString('utf8'))
    : [];
  const sheetNames = extractWorkbookSheetNames(entries);
  const sheets = entries
    .filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/u.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }))
    .map((entry, index) => {
      const rows = extractWorksheetRows(entry.data.toString('utf8'), sharedStringValues);
      const text = rows.map((row) => row.join('\t')).join('\n');
      return {
        index: index + 1,
        name: sheetNames[index] || `Sheet ${index + 1}`,
        rows,
        text: limitPreviewText(text),
      };
    })
    .filter((sheet) => sheet.rows.length || sheet.text);
  return { sheets };
}

function extractWorkbookSheetNames(entries: ZipEntry[]) {
  const workbook = entries.find((entry) => entry.name === 'xl/workbook.xml');
  if (!workbook) return [];
  const names: string[] = [];
  const xml = workbook.data.toString('utf8');
  const sheetPattern = /<sheet\b[^>]*\bname="([^"]*)"[^>]*>/gu;
  let match: RegExpExecArray | null;
  while ((match = sheetPattern.exec(xml))) {
    names.push(decodeXmlEntities(match[1]));
  }
  return names;
}

function extractSharedStrings(xml: string) {
  const values: string[] = [];
  const itemPattern = /<si\b[\s\S]*?<\/si>/gu;
  let match: RegExpExecArray | null;
  while ((match = itemPattern.exec(xml))) {
    values.push(normalizeWhitespace(extractXmlText(match[0])));
  }
  return values;
}

function extractWorksheetRows(xml: string, sharedStrings: string[]) {
  const rows: string[][] = [];
  const rowPattern = /<row\b[\s\S]*?<\/row>/gu;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowPattern.exec(xml)) && rows.length < MAX_PREVIEW_ROWS_PER_SHEET) {
    const cells: string[] = [];
    const cellPattern = /<c\b([^>]*)>([\s\S]*?)<\/c>/gu;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellPattern.exec(rowMatch[0])) && cells.length < MAX_PREVIEW_COLUMNS) {
      const value = extractWorksheetCellValue(cellMatch[1], cellMatch[2], sharedStrings);
      cells.push(value);
    }
    if (cells.some((cell) => cell.trim())) {
      rows.push(cells);
    }
  }
  return rows;
}

function extractWorksheetCellValue(attributes: string, body: string, sharedStrings: string[]) {
  const typeMatch = attributes.match(/\bt="([^"]+)"/u);
  const type = typeMatch?.[1] ?? '';
  if (type === 'inlineStr') {
    return normalizeWhitespace(extractXmlText(body));
  }

  const valueMatch = body.match(/<v>([\s\S]*?)<\/v>/u);
  if (!valueMatch) {
    return normalizeWhitespace(extractXmlText(body));
  }

  const rawValue = decodeXmlEntities(valueMatch[1]);
  if (type === 's') {
    const sharedIndex = Number.parseInt(rawValue, 10);
    return Number.isFinite(sharedIndex) ? (sharedStrings[sharedIndex] ?? '') : '';
  }
  return rawValue;
}

function extractXmlText(xml: string) {
  return decodeXmlEntities(xml.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' '));
}

function decodeXmlEntities(value: string) {
  return value
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&amp;/gu, '&')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'");
}

function normalizeWhitespace(value: string) {
  return value
    .split(String.fromCharCode(0))
    .join('')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

function firstPreviewLine(value: string) {
  return (
    value
      .split(/\r?\n/u)
      .find((line) => line.trim())
      ?.trim()
      .slice(0, 80) ?? ''
  );
}

function limitPreviewText(value: string) {
  return value.length > MAX_PREVIEW_TEXT_LENGTH
    ? `${value.slice(0, MAX_PREVIEW_TEXT_LENGTH)}\n...`
    : value;
}
