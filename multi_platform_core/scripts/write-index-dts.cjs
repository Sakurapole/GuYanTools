const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.resolve(__dirname, '..');
const target = path.join(packageRoot, 'index.d.ts');

const content = `export function recognizeScreenshotUiBlocks(pngBytes: Buffer, optionsJson?: string): Promise<string>;
export function captureScreenshotFrameNative(x: number, y: number, width: number, height: number, scaleFactor: number): Promise<string>;
export function clearScreenshotFrameNative(): void;
export function captureScreenshotRegionNative(x: number, y: number, width: number, height: number, scaleFactor: number, allowFreshCapture?: boolean): Promise<Buffer>;
export function listVisibleWindowsNative(): Promise<string>;

export class JsTerminalHost {
  constructor(...args: unknown[]);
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
  [key: string]: any;
}

export class JsFtpHost {
  constructor(db: JsDatabase);
  [key: string]: any;
}

export class JsMultiDeviceClipboardHost {
  constructor(db: JsDatabase);
  [key: string]: any;
}
`;

fs.writeFileSync(target, content);
