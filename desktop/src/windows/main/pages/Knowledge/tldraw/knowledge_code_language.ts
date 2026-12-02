import { StreamLanguage } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { cpp, java } from '@codemirror/legacy-modes/mode/clike';
import { shell } from '@codemirror/legacy-modes/mode/shell';

export const KNOWLEDGE_CODE_LANGUAGES = [
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'bash', label: 'Bash' },
  { value: 'java', label: 'Java' },
  { value: 'python', label: 'Python' },
  { value: 'cpp', label: 'C++' },
] as const;

export type KnowledgeCodeLanguage = (typeof KNOWLEDGE_CODE_LANGUAGES)[number]['value'];

const LANGUAGE_ALIASES: Record<string, KnowledgeCodeLanguage> = {
  bash: 'bash',
  c: 'cpp',
  'c++': 'cpp',
  cpp: 'cpp',
  java: 'java',
  javascript: 'javascript',
  js: 'javascript',
  'text/javascript': 'javascript',
  py: 'python',
  python: 'python',
  sh: 'bash',
  shell: 'bash',
  ts: 'typescript',
  typescript: 'typescript',
};

export function normalizeKnowledgeCodeLanguage(
  language: string | null | undefined
): KnowledgeCodeLanguage {
  return (
    LANGUAGE_ALIASES[
      String(language ?? '')
        .trim()
        .toLowerCase()
    ] ?? 'javascript'
  );
}

export function getKnowledgeCodeLanguageExtension(language: string | null | undefined): Extension {
  switch (normalizeKnowledgeCodeLanguage(language)) {
    case 'bash':
      return defineLegacyLanguage(shell);
    case 'cpp':
      return defineLegacyLanguage(cpp);
    case 'java':
      return defineLegacyLanguage(java);
    case 'python':
      return python();
    case 'typescript':
      return javascript({ typescript: true, jsx: true });
    case 'javascript':
    default:
      return javascript({ jsx: true });
  }
}

function defineLegacyLanguage(parser: unknown): Extension {
  return StreamLanguage.define(parser as Parameters<typeof StreamLanguage.define>[0]);
}
