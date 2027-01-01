import type { ScreenshotRect } from './screenshot';

export const NATIVE_SCREENSHOT_PLUGIN_ID = 'guyantools.screenshot-native' as const;
export const NATIVE_SCREENSHOT_CHANNELS = {
  prepare: 'runtime.screenshot.window.prepare',
  open: 'runtime.screenshot.session.open',
  dismiss: 'runtime.screenshot.session.dismiss',
  capture: 'runtime.screenshot.capture',
  record: 'runtime.screenshot.record',
  recordOpen: 'runtime.screenshot.record.open',
  recordStop: 'runtime.screenshot.record.stop',
  recordEvent: 'runtime.screenshot.record.event',
  output: 'runtime.screenshot.output',
  state: 'runtime.screenshot.session.state',
  cancel: 'runtime.screenshot.session.cancel',
  complete: 'runtime.screenshot.session.complete',
  pin: 'runtime.screenshot.pin',
  pinEvent: 'runtime.screenshot.pin.event',
  materialize: 'runtime.screenshot.materialize',
  ocr: 'runtime.screenshot.ocr',
  ocrState: 'runtime.screenshot.ocr.state',
} as const;

export type NativeScreenshotCaptureMode = 'region' | 'window' | 'fullscreen';
export type NativeScreenshotSessionState =
  | 'starting'
  | 'selecting'
  | 'editing'
  | 'outputting'
  | 'completed'
  | 'cancelled'
  | 'failed';
export type NativeScreenshotAnnotationTool =
  'rect' | 'ellipse' | 'arrow' | 'line' | 'text' | 'pen' | 'mosaic' | 'highlight' | 'number';
export type NativeScreenshotOutputKind = 'clipboard' | 'file' | 'pin' | 'knowledge';
export type NativeScreenshotFileFormat = 'png' | 'jpeg' | 'webp' | 'bmp';
export type NativeScreenshotOcrLanguage = 'auto' | 'zh-Hans' | 'zh-Hant' | 'en' | 'ja';
export type NativeScreenshotOcrQuality = 'fast' | 'balanced' | 'accurate';
export type NativeScreenshotOcrProvider =
  | 'auto'
  | 'windows-media-ocr'
  | 'paddleocr-onnx';

export interface NativeScreenshotOcrRequest {
  sessionId: string;
  assetId: string;
  cropRevision: number;
  language: NativeScreenshotOcrLanguage;
  quality: NativeScreenshotOcrQuality;
  provider?: NativeScreenshotOcrProvider;
  includeAnnotations?: boolean;
}

export interface NativeScreenshotOcrWord {
  text: string;
  confidence: number;
  rect: ScreenshotRect;
}

export interface NativeScreenshotOcrLine {
  text: string;
  confidence: number;
  rect: ScreenshotRect;
  words: NativeScreenshotOcrWord[];
}

export interface NativeScreenshotOcrResult {
  sessionId: string;
  assetId: string;
  cropRevision: number;
  provider: string;
  backend: string;
  model: string;
  language: string;
  text: string;
  lines: NativeScreenshotOcrLine[];
  elapsedMs: number;
  warnings: string[];
}

export interface NativeScreenshotDisplay {
  id: number;
  scaleFactor: number;
  /** Captured before selection so a 180 degree change cannot go unnoticed. */
  rotation?: number;
  logicalBounds: ScreenshotRect;
  physicalBounds: ScreenshotRect;
  workArea: ScreenshotRect;
}

export interface NativeScreenshotWindowTarget {
  id: string;
  title: string;
  bounds: ScreenshotRect;
  displayId?: number;
  boundsExact?: boolean;
  processName?: string;
}

export interface NativeScreenshotSessionRequest {
  mode: NativeScreenshotCaptureMode;
  traceId?: string;
}

export interface NativeScreenshotSessionBootstrap {
  sessionId: string;
  traceId: string;
  request: NativeScreenshotSessionRequest;
  display: NativeScreenshotDisplay;
  saveOptions?: {
    desktopDirectory: string;
    allowFolderPicker: boolean;
    allowFixedDirectories?: boolean;
  };
  ocrProvider?: NativeScreenshotOcrProvider;
}

export interface NativeScreenshotAssetRef {
  assetId: string;
  width: number;
  height: number;
  displayId: number;
  logicalRegion: ScreenshotRect;
  capturedAt: string;
  /** Monotonically increasing crop revision for re-cropping an active session. */
  cropRevision?: number;
}

export interface NativeScreenshotAnnotation {
  id: string;
  tool: NativeScreenshotAnnotationTool;
  points: Array<{ x: number; y: number }>;
  color: string;
  strokeWidth: number;
  text?: string;
  fontSize?: number;
  opacity?: number;
}

export interface NativeScreenshotCaptureInput {
  sessionId: string;
  displayId: number;
  /** Physical pixels relative to the frozen display, never virtual desktop coordinates. */
  pixelRegion: ScreenshotRect;
  cropRevision?: number;
}

export interface NativeScreenshotRecordInput {
  sessionId: string;
  assetId: string;
}

export interface NativeRecordingOpen extends NativeScreenshotRecordInput {
  recordingId: string;
  display: NativeScreenshotDisplay;
  /** Physical pixels relative to display.physicalBounds. */
  region: ScreenshotRect;
  outputPath: string;
  hasRecovery: boolean;
}

export interface NativeRecordingStop {
  recordingId: string;
  reason?: string;
}

export type NativeRecordingEvent = { sessionId: string; recordingId: string } & (
  | {
      action: 'completed';
      width: number;
      height: number;
      durationMs: number;
      notice?: string | null;
    }
  | { action: 'discarded' | 'retained' | 'recover' }
);

export interface NativeScreenshotOutputInput {
  sessionId: string;
  assetId: string;
  kind: NativeScreenshotOutputKind;
  pinId?: number;
  fileName?: string;
  /** Absolute path selected in the custom screenshot save window. */
  filePath?: string;
  fileFormat?: NativeScreenshotFileFormat;
  outputWidth?: number;
  outputHeight?: number;
  annotations?: NativeScreenshotAnnotation[];
}

export interface NativeScreenshotHostError {
  code:
    | 'SCREENSHOT_SESSION_INVALID'
    | 'SCREENSHOT_ASSET_INVALID'
    | 'SCREENSHOT_BOUNDS_INVALID'
    | 'SCREENSHOT_CAPTURE_FAILED'
    | 'SCREENSHOT_OUTPUT_DENIED'
    | 'SCREENSHOT_HOST_DISCONNECTED';
  message: string;
  retryable: boolean;
}

export function clampScreenshotRect(rect: ScreenshotRect, bounds: ScreenshotRect): ScreenshotRect {
  const left = Math.max(rect.x, bounds.x);
  const top = Math.max(rect.y, bounds.y);
  const right = Math.min(rect.x + rect.width, bounds.x + bounds.width);
  const bottom = Math.min(rect.y + rect.height, bounds.y + bounds.height);
  if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) {
    throw new Error('SCREENSHOT_BOUNDS_INVALID');
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
