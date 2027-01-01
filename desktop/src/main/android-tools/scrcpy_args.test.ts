import { describe, expect, it } from 'vitest';
import { buildAudioArgs, buildMirrorArgs, buildOtgArgs, selectTurboCodec } from './scrcpy_args';

describe('scrcpy argument builders', () => {
  it('keeps H.264 on hardware or ambiguous reports and only prefers supported VP8 over software AVC', () => {
    const vp8 = '    --video-codec=vp8 --video-encoder=c2.android.vp8.encoder (sw)\r\n';
    const sw = '    --video-codec=h264 --video-encoder=c2.android.avc.encoder (sw)\n';
    const hw = '    --video-codec=h264 --video-encoder=example.avc (hw)\n';
    expect(selectTurboCodec(sw + vp8)).toBe('vp8');
    for (const report of ['', sw, vp8, sw + hw + vp8, sw.replace('(sw)', '') + vp8])
      expect(selectTurboCodec(report)).toBe('h264');
  });

  it('builds a UHID mirror/control command by default', () => {
    expect(buildMirrorArgs({ deviceSerial: 'ABC' })).toEqual([
      '--serial=ABC',
      '--video-codec=h264',
      '--max-size=1600',
      '--max-fps=60',
      '--video-bit-rate=8M',
      '--video-buffer=0',
      '--print-fps',
      '--keyboard=uhid',
      '--mouse=uhid',
    ]);
  });

  it('allows the caller to select SDK keyboard and mouse injection', () => {
    expect(
      buildMirrorArgs({ deviceSerial: 'ABC', keyboard: 'sdk', mouse: 'sdk' }).slice(-2)
    ).toEqual(['--keyboard=sdk', '--mouse=sdk']);
  });

  it('uses a low-latency video-only path without injecting keyboard or mouse options', () => {
    const args = buildMirrorArgs({
      deviceSerial: '192.168.1.2:34567',
      profile: 'smooth',
      maxFps: 120,
      audio: false,
      control: false,
      fullscreen: true,
    });
    expect(args).toEqual([
      '--serial=192.168.1.2:34567',
      '--video-codec=h264',
      '--max-size=1280',
      '--max-fps=120',
      '--video-bit-rate=6M',
      '--video-buffer=0',
      '--print-fps',
      '--no-mipmaps',
      '--no-audio',
      '--fullscreen',
      '--no-control',
    ]);
  });

  it('adds jitter buffering only on request, independently of quality', () => {
    expect(buildMirrorArgs({ deviceSerial: 'ABC', profile: 'hd', bufferMs: 16 })).toEqual(
      expect.arrayContaining(['--video-buffer=16', '--max-size=1920', '--video-bit-rate=12M'])
    );
  });

  it('sets the high-refresh low-resolution preset without forcing an unsupported encoder', () => {
    const args = buildMirrorArgs({ deviceSerial: 'ABC', profile: 'turbo' });
    expect(args).toEqual(
      expect.arrayContaining([
        '--max-size=960',
        '--max-fps=120',
        '--video-bit-rate=4M',
        '--video-buffer=0',
        '--no-mipmaps',
      ])
    );
    expect(args).not.toContain('--no-audio');
    expect(buildMirrorArgs({ deviceSerial: 'ABC', profile: 'turbo', maxFps: 60 })).toContain(
      '--max-fps=60'
    );
  });

  it('builds audio-only playback and Android 13 duplication arguments', () => {
    expect(buildAudioArgs({ deviceSerial: 'ABC', sdkLevel: 33, duplicateOnDevice: true })).toEqual([
      '--serial=ABC',
      '--no-window',
      '--no-video',
      '--no-control',
      '--require-audio',
      '--audio-source=playback',
      '--audio-dup',
    ]);
    expect(buildAudioArgs({ deviceSerial: 'ABC' })).toEqual([
      '--serial=ABC',
      '--no-window',
      '--no-video',
      '--no-control',
      '--require-audio',
    ]);
  });

  it('rejects audio duplication on Android versions below 13', () => {
    expect(() =>
      buildAudioArgs({ deviceSerial: 'ABC', sdkLevel: 32, duplicateOnDevice: true })
    ).toThrow('ANDROID_AUDIO_UNSUPPORTED');
  });

  it('builds OTG arguments with explicit keyboard and mouse switches', () => {
    expect(buildOtgArgs({ deviceSerial: 'ABC', keyboard: true, mouse: false })).toEqual([
      '--serial=ABC',
      '--otg',
      '--keyboard=aoa',
      '--mouse=disabled',
    ]);
  });

  it('rejects empty or whitespace-only serials', () => {
    expect(() => buildMirrorArgs({ deviceSerial: '  ' })).toThrow('ANDROID_DEVICE_NOT_FOUND');
  });
});
