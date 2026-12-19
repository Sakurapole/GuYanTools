import type { NativeScreenshotSessionState } from './native_screenshot';

export type ScreenshotCaptureMode = 'region' | 'window' | 'fullscreen';

export type ScreenshotRecognitionSource = 'local-heuristic' | 'ai-vision' | 'paddleocr-onnx';

export type ScreenshotUiBlockKind =
  'button' | 'input' | 'card' | 'list_item' | 'navigation' | 'image' | 'group' | 'unknown';

export interface ScreenshotRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenshotCaptureRequest {
  mode: ScreenshotCaptureMode;
  traceId?: string;
}

export interface ScreenshotCaptureImage {
  pngBase64: string;
  mimeType: 'image/png';
  byteSize: number;
  displayId: number;
  region: ScreenshotRect;
  capturedAt: string;
}

export interface ScreenshotUiBlockFeatures {
  edgeDensity: number;
  fillRatio: number;
  aspectRatio: number;
  horizontalAlignmentScore: number;
  repeatedSiblingScore: number;
}

export interface ScreenshotUiBlock {
  id: string;
  kind: ScreenshotUiBlockKind;
  rect: ScreenshotRect;
  confidence: number;
  parentId?: string;
  childIds: string[];
  source: ScreenshotRecognitionSource;
  features: ScreenshotUiBlockFeatures;
  text?: string;
  textConfidence?: number;
  ocrProvider?: 'paddleocr-onnx';
  metadata?: Record<string, unknown>;
}

export interface ScreenshotRecognitionResult {
  image: ScreenshotCaptureImage;
  blocks: ScreenshotUiBlock[];
  elapsedMs: number;
  warnings: string[];
  annotations?: ScreenshotAnnotationElement[];
}

export interface ScreenshotStartCaptureResult {
  accepted: boolean;
  sessionId?: string;
}

export interface ScreenshotSessionStateEvent {
  sessionId?: string;
  state: NativeScreenshotSessionState;
  message?: string;
}

export interface ScreenshotApi {
  startCapture: (input?: ScreenshotCaptureRequest) => Promise<ScreenshotStartCaptureResult>;
  cancelCapture: () => Promise<void>;
  onCaptureResult: (listener: (result: ScreenshotRecognitionResult) => void) => () => void;
  onCaptureState: (listener: (event: ScreenshotSessionStateEvent) => void) => () => void;
  saveToClipboard: (pngBase64: string) => Promise<void>;
  saveToFile: (pngBase64: string, defaultName?: string) => Promise<{ filePath: string } | null>;
  pinImage: (pngBase64: string) => Promise<{ pinId: number }>;
}

// ── 标注相关类型 ──────────────────────────────────────────────

export type ScreenshotAnnotationTool =
  'rect' | 'ellipse' | 'arrow' | 'line' | 'text' | 'pen' | 'mosaic' | 'highlight' | 'number';

export interface ScreenshotAnnotationElement {
  id: string;
  tool: ScreenshotAnnotationTool;
  points: Array<{ x: number; y: number }>;
  color: string;
  strokeWidth: number;
  text?: string;
  fontSize?: number;
  opacity?: number;
}

export interface ScreenshotAnnotationStyle {
  color: string;
  strokeWidth: number;
  fontSize: number;
}

// ── 窗口检测类型 ──────────────────────────────────────────────
