interface CanvasWorkerRequest {
  code: string;
}

const workerScope = self as typeof globalThis;
const maxOutputCharacters = 20_000;

workerScope.onmessage = async (event: MessageEvent<CanvasWorkerRequest>) => {
  const output: string[] = [];
  let outputLength = 0;
  const write = (...values: unknown[]) => {
    if (outputLength >= maxOutputCharacters) return;
    const line = values.map(formatValue).join(' ').slice(0, maxOutputCharacters - outputLength);
    output.push(line);
    outputLength += line.length;
  };
  const blocked = () => Promise.reject(new Error('网络访问已被画布代码运行器阻止'));
  const blockedWebSocket = class {
    constructor() {
      throw new Error('WebSocket 已被画布代码运行器阻止');
    }
  } as unknown as typeof WebSocket;
  const blockedXmlHttpRequest = class {
    constructor() {
      throw new Error('XMLHttpRequest 已被画布代码运行器阻止');
    }
  } as unknown as typeof XMLHttpRequest;
  const blockedImportScripts = () => {
    throw new Error('外部脚本已被画布代码运行器阻止');
  };
  Object.defineProperties(workerScope, {
    fetch: { configurable: false, value: blocked },
    WebSocket: { configurable: false, value: blockedWebSocket },
    XMLHttpRequest: { configurable: false, value: blockedXmlHttpRequest },
    importScripts: { configurable: false, value: blockedImportScripts },
    WebTransport: { configurable: false, value: blockedWebTransport },
    EventSource: { configurable: false, value: blockedEventSource },
    SharedWorker: { configurable: false, value: blockedSharedWorker },
    BroadcastChannel: { configurable: false, value: blockedBroadcastChannel },
  });
  const consoleApi = { log: write, info: write, warn: write, error: write };

  try {
    const execute = new Function(
      'console',
      'fetch',
      'WebSocket',
      'XMLHttpRequest',
      'importScripts',
      event.data.code
    );
    const result = await execute(
      consoleApi,
      blocked,
      blockedWebSocket,
      blockedXmlHttpRequest,
      blockedImportScripts
    );
    if (result !== undefined) write(result);
    workerScope.postMessage({ status: 'completed', output: output.join('\n') });
  } catch (error) {
    workerScope.postMessage({
      status: 'failed',
      output: output.join('\n'),
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

const blockedWebTransport = blockedConstructor('WebTransport');
const blockedEventSource = blockedConstructor('EventSource');
const blockedSharedWorker = blockedConstructor('SharedWorker');
const blockedBroadcastChannel = blockedConstructor('BroadcastChannel');

function blockedConstructor(name: string) {
  return class {
    constructor() {
      throw new Error(`${name} 已被画布代码运行器阻止`);
    }
  };
}

function formatValue(value: unknown) {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
