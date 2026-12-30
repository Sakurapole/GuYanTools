// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decode, encode } from './project';
import { sampleTracks } from './compositor';
import { arrange } from './ink';
import { traceContours } from './contours';
import type { MotionSample } from '@guyantools/plugin-sdk';

const settings = {
  duration: 4,
  detail: 58,
  thickness: 1,
  zoom: false,
  showTitle: true,
  position: 'top-left',
  title: '云',
  subtitle: 'Welcome',
};
const samples: MotionSample[] = [{ id: 'sun', name: 'Sky', type: 'video' }];
const line = (data: unknown) => new TextEncoder().encode(JSON.stringify(data) + '\n');
const first = { version: 1, name: 'Sun', sample: 'sun', type: 'video', start: 1.23, settings };
describe('motion project codec', () => {
  it('opens v1 sample references, preserves the start and does not embed package bytes', async () => {
    const old = decode(line(first), samples);
    expect(old).toEqual({ sample: samples[0], source: undefined, start: 1.23, settings });
    const bytes = await encode(
      { sample: 'sun', name: 'Sun', type: 'video', file: new Blob(['ignored']) },
      1.23,
      settings
    );
    expect(bytes.length).toBe(line(first).length);
    expect(decode(bytes, samples)).toEqual(old);
  });
  it('round trips a copy of imported media and rejects invalid or missing project data', async () => {
    const file = new Blob([new Uint8Array([0, 10, 255, 5])], { type: 'image/png' });
    const data = await encode({ sample: '', name: '海.png', type: 'image', file }, 0, settings);
    const reopened = decode(data, samples);
    expect(reopened.settings).toEqual(settings);
    expect(reopened.source?.file.type).toBe('image/png');
    expect(await reopened.source?.file.arrayBuffer()).toEqual(await file.arrayBuffer());
    for (const value of [
      { ...first, version: 2 },
      { ...first, start: -1 },
      { ...first, type: 'image' },
      { ...first, sample: 'other' },
      { ...first, sample: undefined },
      {},
    ])
      expect(() => decode(line(value), samples)).toThrow();
    expect(() => decode(new Uint8Array(17000), samples)).toThrow();
  });
  it('interpolates all tracks, including flat media, and handles a portrait with no edges', () => {
    const timeline = {
      colorAt: 0.3,
      hold: 0.2,
      inspect: 0.4,
      tracks: [0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1.04, 1],
    };
    expect(sampleTracks(timeline, 0.5)).toEqual({
      draw: 0.5,
      ink: 0.5,
      color: 0.5,
      title: 0.5,
      fade: 0.5,
      zoom: 1.02,
      flat: 0.5,
    });
    expect(sampleTracks(timeline, -1).draw).toBe(0);
    expect(sampleTracks(timeline, 2).draw).toBe(1);
    expect(() => sampleTracks({ ...timeline, tracks: [0, 1] }, 0)).toThrow();
    const width = 64,
      height = 120;
    const rgba = new Uint8ClampedArray(4 * width * height).fill(255);
    expect(arrange(traceContours(rgba, width, height), 80)).toHaveLength(0);
    for (let y = 20; y < 96; y++)
      for (let x = 18; x < 44; x++) rgba.fill(0, 4 * (y * width + x), 4 * (y * width + x) + 3);
    expect(arrange(traceContours(rgba, width, height), 50).length).toBeGreaterThan(0);
  });
});
