import { traceContours } from './contours';
self.onmessage = ({
  data,
}: MessageEvent<{ rgba: Uint8ClampedArray; width: number; height: number }>) => {
  const result = traceContours(data.rgba, data.width, data.height);
  self.postMessage(result, { transfer: [result.packed.buffer] });
};
