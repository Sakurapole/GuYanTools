import { describe, expect, it } from 'vitest';
import {
  getKnowledgeCodeLanguageExtension,
  KNOWLEDGE_CODE_LANGUAGES,
  normalizeKnowledgeCodeLanguage,
} from './knowledge_code_language';

describe('knowledge canvas code languages', () => {
  it('normalizes common fenced-code aliases to supported languages', () => {
    expect(normalizeKnowledgeCodeLanguage('JS')).toBe('javascript');
    expect(normalizeKnowledgeCodeLanguage('ts')).toBe('typescript');
    expect(normalizeKnowledgeCodeLanguage('shell')).toBe('bash');
    expect(normalizeKnowledgeCodeLanguage('c++')).toBe('cpp');
    expect(normalizeKnowledgeCodeLanguage('unknown')).toBe('javascript');
  });

  it('provides syntax extensions for every supported language', () => {
    expect(KNOWLEDGE_CODE_LANGUAGES).toHaveLength(6);
    for (const language of KNOWLEDGE_CODE_LANGUAGES) {
      expect(getKnowledgeCodeLanguageExtension(language.value)).toBeDefined();
    }
  });
});
