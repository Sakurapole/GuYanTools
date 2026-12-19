const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.resolve(__dirname, '..');
const target = path.join(packageRoot, 'index.d.ts');

const content = `export function recognizeScreenshotUiBlocks(pngBytes: Buffer, optionsJson?: string): Promise<string>;
export function captureScreenshotFrameNative(x: number, y: number, width: number, height: number, scaleFactor: number): Promise<string>;
export function writeScreenshotFrameNative(filePath: string): Promise<string>;
export function clearScreenshotFrameNative(): void;
export function captureScreenshotRegionNative(x: number, y: number, width: number, height: number, scaleFactor: number, allowFreshCapture?: boolean): Promise<Buffer>;
export function captureScreenshotRegionNativeToFile(x: number, y: number, width: number, height: number, scaleFactor: number, allowFreshCapture: boolean, filePath: string): Promise<string>;
export function listVisibleWindowsNative(): Promise<string>;

export class JsTerminalHost {
  constructor(...args: unknown[]);
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  [key: string]: any;
}

export class JsDatabase {
  constructor(path: string);
  static newInMemory(): JsDatabase;
  getAllTodoLists(): Promise<Array<{ id: string }>>;
  [key: string]: any;
}

export class JsSshHost {
  constructor(db: JsDatabase);
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  [key: string]: any;
}

export class JsFtpHost {
  constructor(db: JsDatabase);
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  [key: string]: any;
}

export class JsMultiDeviceClipboardHost {
  constructor(db: JsDatabase);
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  [key: string]: any;
}
`;

fs.writeFileSync(target, content);
