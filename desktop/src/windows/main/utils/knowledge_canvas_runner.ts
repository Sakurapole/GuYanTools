export interface CanvasRunResult {
  runId: string;
  status: 'completed' | 'failed' | 'timed_out';
  output: string;
  error?: string;
}

export function isCanvasCodeLanguageRunnable(language: string): boolean {
  return ['js', 'javascript', 'text/javascript'].includes(language.trim().toLowerCase());
}

export function runCanvasCode(code: string): Promise<CanvasRunResult> {
  const runId = crypto.randomUUID();

  return new Promise((resolve) => {
    let worker: Worker | null = null;
    let settled = false;
    const finish = (result: CanvasRunResult) => {
      if (settled) return;
      settled = true;
      worker?.terminate();
      window.clearTimeout(timeoutId);
      resolve(result);
    };
    const timeoutId = window.setTimeout(
      () => finish({ runId, status: 'timed_out', output: '', error: '代码运行器无响应' }),
      3_000
    );

    try {
      worker = new Worker(new URL('./knowledge_canvas_worker.ts', import.meta.url), {
        type: 'module',
        name: 'guyantools-canvas-code-runner',
      });
    } catch (error) {
      finish({
        runId,
        status: 'failed',
        output: '',
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    worker.onmessage = (event: MessageEvent<Partial<CanvasRunResult>>) => {
      finish({
        runId,
        status: event.data.status === 'failed' ? 'failed' : 'completed',
        output: typeof event.data.output === 'string' ? event.data.output.slice(0, 20_000) : '',
        error: typeof event.data.error === 'string' ? event.data.error.slice(0, 4_000) : undefined,
      });
    };
    worker.onerror = (event) =>
      finish({
        runId,
        status: 'failed',
        output: '',
        error: event.message || '代码 Worker 启动失败',
      });
    worker.postMessage({ code: code.slice(0, 50_000) });
  });
}
