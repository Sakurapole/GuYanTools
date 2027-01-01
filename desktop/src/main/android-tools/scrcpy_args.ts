import {
  ANDROID_MIRROR_PROFILES,
  androidMirrorBitRate,
  type AndroidMirrorInput,
  type AndroidVideoCodec,
} from '@/contracts/android-tools';

interface AudioArgsInput {
  deviceSerial?: string;
  serial?: string;
  sdkLevel?: number;
  duplicateOnDevice?: boolean;
}

interface OtgArgsInput {
  deviceSerial: string;
  keyboard?: boolean;
  mouse?: boolean;
}

function normalizeSerial(serial: string) {
  const normalized = serial.trim();
  if (!normalized || normalized.length > 256 || /[\r\n]/.test(normalized)) {
    throw new Error('ANDROID_DEVICE_NOT_FOUND');
  }
  return normalized;
}

// Older devices may not identify hardware/software encoders. Keep H.264
// unless the entire reported H.264 set is software and VP8 is available.
export function selectTurboCodec(report: string): AndroidVideoCodec {
  const rows = report.split(/\r?\n/).filter((line) => line.includes('--video-encoder='));
  const avc = rows.filter((line) => line.includes('--video-codec=h264 '));
  return avc.length &&
    avc.every((line) => line.includes('(sw)')) &&
    rows.some((line) => line.includes('--video-codec=vp8 '))
    ? 'vp8'
    : 'h264';
}

export function buildMirrorArgs(input: AndroidMirrorInput) {
  const serial = normalizeSerial(input.deviceSerial);
  const { profile = 'balanced', bufferMs = 0 } = input;
  const maxFps = input.maxFps ?? ANDROID_MIRROR_PROFILES[profile].defaultFps;
  const args = [
    `--serial=${serial}`,
    input.codec === 'vp8' ? '--video-codec=vp8' : '--video-codec=h264',
    `--max-size=${ANDROID_MIRROR_PROFILES[profile].maxSize}`,
    `--max-fps=${maxFps}`,
    `--video-bit-rate=${androidMirrorBitRate(profile, maxFps)}M`,
    `--video-buffer=${bufferMs}`,
    '--print-fps',
  ];
  if (profile === 'smooth' || profile === 'turbo') args.push('--no-mipmaps');
  if (input.audio === false) args.push('--no-audio');
  if (input.fullscreen) args.push('--fullscreen');
  if (input.control === false) args.push('--no-control');
  else args.push(`--keyboard=${input.keyboard ?? 'uhid'}`, `--mouse=${input.mouse ?? 'uhid'}`);
  return args;
}

export function buildAudioArgs(input: AudioArgsInput) {
  const serial = normalizeSerial(input.deviceSerial ?? input.serial ?? '');
  const args = [
    `--serial=${serial}`,
    '--no-window',
    '--no-video',
    '--no-control',
    '--require-audio',
  ];
  if (input.duplicateOnDevice) {
    if (!input.sdkLevel || input.sdkLevel < 33) {
      throw new Error('ANDROID_AUDIO_UNSUPPORTED');
    }
    args.push('--audio-source=playback', '--audio-dup');
  }
  return args;
}

export function buildOtgArgs(input: OtgArgsInput) {
  const serial = normalizeSerial(input.deviceSerial);
  if (input.keyboard === false && input.mouse === false) throw new Error('ANDROID_PAYLOAD_INVALID');
  return [
    `--serial=${serial}`,
    '--otg',
    `--keyboard=${input.keyboard === false ? 'disabled' : 'aoa'}`,
    `--mouse=${input.mouse === false ? 'disabled' : 'aoa'}`,
  ];
}
