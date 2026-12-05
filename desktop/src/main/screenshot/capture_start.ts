import type { ScreenshotCaptureRequest, ScreenshotStartCaptureResult } from '@/contracts/screenshot';

interface ScreenshotCaptureStartOptions {
  useNative: boolean;
  startNative: (request: ScreenshotCaptureRequest) => Promise<ScreenshotStartCaptureResult>;
  startElectron: (request: ScreenshotCaptureRequest) => Promise<ScreenshotStartCaptureResult>;
  onNativeFailure?: (error: unknown) => void;
}

export async function startScreenshotCaptureWithFallback(
  request: ScreenshotCaptureRequest,
  options: ScreenshotCaptureStartOptions
): Promise<ScreenshotStartCaptureResult> {
  if (!options.useNative) return options.startElectron(request);

  try {
    return await options.startNative(request);
  } catch (error) {
    options.onNativeFailure?.(error);
    return options.startElectron(request);
  }
}
