import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

const ipcSource = readSource('src/main/knowledge/ipc.ts');
const coreSource = readSource('../multi_platform_core/src/services/knowledge_service.rs');
const contractSource = readSource('src/contracts/knowledge.ts');
const preloadSource = readSource('src/preload.ts');
const pageSource = readSource('src/windows/main/pages/Knowledge/KnowledgePage.vue');
const treeSource = readSource('src/windows/main/pages/Knowledge/components/KnowledgeTreeNode.vue');
const mainSource = readSource('src/main/index.ts');
const previewSource = readSource('src/main/knowledge/text_extractor.ts');

describe('knowledge original-file import and preview', () => {
  it('imports original files without extracting text or creating extraction jobs', () => {
    const importHandler = ipcSource.slice(
      ipcSource.indexOf('async function importKnowledgeFiles('),
      ipcSource.indexOf('async function removePathIfExists(')
    );
    const importService = coreSource.slice(
      coreSource.indexOf('pub fn import_document('),
      coreSource.indexOf('pub fn list_index_jobs(')
    );

    expect(importHandler).not.toContain('extractKnowledgeText(');
    expect(importHandler).not.toContain('extractedText:');
    expect(importService).not.toContain('create_index_job(');
    expect(importService).not.toContain('asset.extracted_text');
    expect(previewSource).not.toContain('extractKnowledgeText');
    expect(previewSource).not.toContain('extractPdf');
  });

  it('exposes a typed original-file preview API through preload', () => {
    expect(contractSource).toContain('interface KnowledgeOriginalFilePreview');
    expect(contractSource).toContain('previewAsset: (assetId: string)');
    expect(preloadSource).toContain("ipcRenderer.invoke('knowledge:preview-asset', assetId)");
  });

  it('renders full file names and removes extracted-text and index-job UI', () => {
    expect(treeSource).not.toContain('text-overflow: ellipsis');
    expect(pageSource).toContain('previewAsset');
    expect(pageSource).not.toContain('已抽取文本');
    expect(pageSource).not.toContain('最近索引任务');
  });

  it('serves configured custom asset directories through the knowledge protocol', () => {
    const protocolHandler = mainSource.slice(
      mainSource.indexOf('private async handleKnowledgeAssetProtocolRequest('),
      mainSource.indexOf('private async processLaunchArgs(')
    );

    expect(protocolHandler).toContain('customAssetDirectory');
    expect(protocolHandler).toContain('isPathInsideRoot');
  });
});
