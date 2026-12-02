import { describe, expect, it } from 'vitest';
import workerSource from './knowledge_canvas_worker.ts?raw';
import { isCanvasCodeLanguageRunnable } from './knowledge_canvas_runner';

describe('canvas code runner worker', () => {
  it('blocks worker network and external script APIs at global scope', () => {
    expect(workerSource).toContain('fetch: { configurable: false, value: blocked }');
    expect(workerSource).toContain('WebSocket: { configurable: false, value: blockedWebSocket }');
    expect(workerSource).toContain(
      'XMLHttpRequest: { configurable: false, value: blockedXmlHttpRequest }'
    );
    expect(workerSource).toContain(
      'importScripts: { configurable: false, value: blockedImportScripts }'
    );
  });

  it('does not import Node, Electron, or preload APIs into the worker', () => {
    expect(workerSource).not.toMatch(/from ['"](?:node:|electron|@\/)/);
    expect(workerSource).not.toMatch(/require\s*\(/);
  });

  it('only enables execution for JavaScript language labels', () => {
    expect(isCanvasCodeLanguageRunnable('')).toBe(false);
    expect(isCanvasCodeLanguageRunnable('JavaScript')).toBe(true);
    expect(isCanvasCodeLanguageRunnable('bash')).toBe(false);
    expect(isCanvasCodeLanguageRunnable('java')).toBe(false);
    expect(isCanvasCodeLanguageRunnable('ts')).toBe(false);
    expect(isCanvasCodeLanguageRunnable('python')).toBe(false);
    expect(isCanvasCodeLanguageRunnable('cpp')).toBe(false);
  });
});
