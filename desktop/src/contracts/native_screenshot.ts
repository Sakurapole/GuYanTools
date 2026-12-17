import type { ScreenshotRect } from './screenshot';

export const NATIVE_SCREENSHOT_PLUGIN_ID = 'guyantools.screenshot-native' as const;
export const NATIVE_SCREENSHOT_CHANNELS = {
  takeSession: 'runtime.screenshot.session.take',
  capture: 'runtime.screenshot.capture',
  preview: 'runtime.screenshot.preview',
  recognize: 'runtime.screenshot.recognize',
  output: 'runtime.screenshot.output',
  cancel: 'runtime.screenshot.session.cancel',
  complete: 'runtime.screenshot.session.complete',
} as const;

export type NativeScreenshotCaptureMode = 'region' | 'window' | 'fullscreen';
export type NativeScreenshotSessionState =
  | 'starting'
  | 'selecting'
  | 'editing'
  | 'recognizing'
  | 'outputting'
  | 'completed'
  | 'cancelled'
  | 'failed';
export type NativeScreenshotAnnotationTool =
  'rect' | 'ellipse' | 'arrow' | 'line' | 'text' | 'pen' | 'mosaic' | 'highlight' | 'number';
export type NativeScreenshotOcrMode = 'local-heuristic' | 'ai-vision' | 'paddleocr-onnx';
export type NativeScreenshotOutputKind = 'clipboard' | 'file' | 'pin' | 'knowledge' | 'ai';

export interface NativeScreenshotDisplay {
  id: number;
  scaleFactor: number;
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
  recognize?: boolean;
  recognitionMode?: NativeScreenshotOcrMode;
  saveToKnowledge?: boolean;
  sendToAi?: boolean;
}

export interface NativeScreenshotSessionBootstrap {
  sessionId: string;
  request: NativeScreenshotSessionRequest;
  displays: NativeScreenshotDisplay[];
  windows: NativeScreenshotWindowTarget[];
  selectedDisplayId: number;
  sessionDirectory: string;
  assetRoot: string;
}

export interface NativeScreenshotAssetRef {
  assetId: string;
  filePath: string;
  mimeType: 'image/png';
  byteSize: number;
  width: number;
  height: number;
  displayId: number;
  logicalRegion: ScreenshotRect;
  capturedAt: string;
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

export type NativeScreenshotSessionCommand =
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset' }
  | { type: 'cancel' }
  | { type: 'confirm' }
  | { type: 'select-mode'; mode: NativeScreenshotCaptureMode }
  | { type: 'set-annotations'; annotations: NativeScreenshotAnnotation[] };

export interface NativeScreenshotCaptureInput {
  sessionId: string;
  displayId: number;
  region: ScreenshotRect;
  sourceWindowId?: string;
}

export interface NativeScreenshotRecognitionInput {
  sessionId: string;
  assetId: string;
  mode: NativeScreenshotOcrMode;
}

export interface NativeScreenshotOutputInput {
  sessionId: string;
  assetId: string;
  kind: NativeScreenshotOutputKind;
  fileName?: string;
  annotations?: NativeScreenshotAnnotation[];
}

export interface NativeScreenshotPreviewInput {
  sessionId: string;
  assetId: string;
  annotations: NativeScreenshotAnnotation[];
}

export interface NativeScreenshotHostError {
  code:
    | 'SCREENSHOT_SESSION_INVALID'
    | 'SCREENSHOT_ASSET_INVALID'
    | 'SCREENSHOT_BOUNDS_INVALID'
    | 'SCREENSHOT_CAPTURE_FAILED'
    | 'SCREENSHOT_OCR_UNAVAILABLE'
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
