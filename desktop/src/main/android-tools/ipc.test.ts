import { describe, expect, it } from 'vitest';
import {
  validateDeviceSerial,
  validateFastbootVarNames,
  validateMirrorInput,
  validateSessionId,
  validateWirelessAddress,
  validateWirelessPair,
} from './ipc_guards';

describe('android IPC payload guards', () => {
  it('only accepts a literal private IPv4 and an explicit valid pairing or connection port', () => {
    for (const endpoint of ['192.168.1.50:5555', '172.31.99.23:65535', '10.0.0.42:33331']) {
      expect(validateWirelessAddress(endpoint)).toBe(endpoint);
    }
    for (const endpoint of [
      '127.0.0.1:5555',
      '10.256.2.1:5555',
      '172.32.0.1:5555',
      '8.8.8.8:53',
      'host:5555',
      '10.0.0.2',
      '10.0.0.2:65536',
      '10.0.0.2:0',
      '10.0.0.2:1\n--help',
      null,
    ]) {
      expect(() => validateWirelessAddress(endpoint)).toThrow('ANDROID_WIRELESS_ADDRESS_INVALID');
    }
    const address = '192.168.10.2:43345';
    expect(validateWirelessPair({ address, code: '012345' })).toEqual({ address, code: '012345' });
    for (const code of [123456, '１２３４５６', '12345', '123456\n', '1234567']) {
      expect(() => validateWirelessPair({ address, code })).toThrow(
        'ANDROID_WIRELESS_CODE_INVALID'
      );
    }
  });

  it('accepts typed projection options and rejects unlisted values or command options', () => {
    const input = {
      deviceSerial: 'USB_1',
      profile: 'smooth',
      maxFps: 120,
      bufferMs: 16,
      control: false,
      audio: false,
      fullscreen: true,
    };
    expect(validateMirrorInput(input)).toEqual(input);
    for (const patch of [
      { profile: '__proto__' },
      { codec: 'bad' },
      { maxFps: '120' },
      { maxFps: 0 },
      { bufferMs: -5 },
      { audio: 1 },
      { keyboard: 'aoa' },
      { args: ['--record=bad'] },
      { control: null as null },
    ]) {
      expect(() => validateMirrorInput({ ...input, ...patch })).toThrow('ANDROID_PAYLOAD_INVALID');
    }
  });

  it('accepts a serial from the device protocol and rejects command injection text', () => {
    expect(validateDeviceSerial('R58M1234567')).toBe('R58M1234567');
    expect(() => validateDeviceSerial('ABC\r\nadb shell rm -rf')).toThrow(
      'ANDROID_DEVICE_NOT_FOUND'
    );
    expect(() => validateDeviceSerial('')).toThrow('ANDROID_DEVICE_NOT_FOUND');
  });

  it('validates session ids without accepting arbitrary paths or command strings', () => {
    expect(validateSessionId('session-123')).toBe('session-123');
    expect(() => validateSessionId('../adb')).toThrow('ANDROID_SESSION_NOT_FOUND');
  });

  it('restricts fastboot variables to the read-only allowlist', () => {
    expect(validateFastbootVarNames(['product', 'current-slot'])).toEqual([
      'product',
      'current-slot',
    ]);
    expect(() => validateFastbootVarNames(['all'])).toThrow('ANDROID_FASTBOOT_OPERATION_DENIED');
  });
});
