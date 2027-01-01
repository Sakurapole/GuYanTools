import { normalizeAccelerator } from '@/shared/shortcuts';
import type { KeyboardReport } from './android_uhid_service';

// Windows VK values differ from USB HID keyboard usages (usage page 0x07).
// The Android helper accepts a boot keyboard report with six simultaneous keys.
const usages: Readonly<Record<number, number>> = {
  8: 0x2a,
  9: 0x2b,
  13: 0x28,
  19: 0x48,
  20: 0x39,
  27: 0x29,
  32: 0x2c,
  33: 0x4b,
  34: 0x4e,
  35: 0x4d,
  36: 0x4a,
  37: 0x50,
  38: 0x52,
  39: 0x4f,
  40: 0x51,
  44: 0x46,
  45: 0x49,
  46: 0x4c,
  48: 0x27,
  93: 0x65,
  96: 0x62,
  106: 0x55,
  107: 0x57,
  109: 0x56,
  110: 0x63,
  111: 0x54,
  144: 0x53,
  145: 0x47,
  173: 0x7f,
  174: 0x81,
  175: 0x80,
  186: 0x33,
  187: 0x2e,
  188: 0x36,
  189: 0x2d,
  190: 0x37,
  191: 0x38,
  192: 0x35,
  219: 0x2f,
  220: 0x31,
  221: 0x30,
  222: 0x34,
  226: 0x64,
};
const modifierBits: Readonly<Record<number, number>> = {
  17: 1,
  162: 1,
  16: 2,
  160: 2,
  18: 4,
  164: 4,
  91: 8,
  163: 16,
  161: 32,
  165: 64,
  92: 128,
};

function keyboardUsage(code: number) {
  if (code >= 65 && code <= 90) return 4 + code - 65;
  if (code >= 49 && code <= 57) return 0x1e + code - 49;
  if (code >= 97 && code <= 105) return 0x59 + code - 97;
  if (code >= 112 && code <= 123) return 0x3a + code - 112;
  return usages[code];
}

export function keyboardReport(pressed: ReadonlySet<number>): KeyboardReport {
  const keys: number[] = [];
  let modifiers = 0;
  for (const key of pressed) {
    modifiers |= modifierBits[key] ?? 0;
    const usage = keyboardUsage(key);
    if (usage && keys.length < 6) keys.push(usage);
  }
  return { modifiers, keys };
}

const shortcutKeys: Readonly<Record<number, string>> = {
  8: 'Backspace',
  9: 'Tab',
  13: 'Enter',
  27: 'Escape',
  32: 'Space',
  33: 'PageUp',
  34: 'PageDown',
  35: 'End',
  36: 'Home',
  37: 'Left',
  38: 'Up',
  39: 'Right',
  40: 'Down',
  45: 'Insert',
  46: 'Delete',
};

export function inputShortcut(code: number, keys: ReadonlySet<number>) {
  const key =
    (code >= 65 && code <= 90) || (code >= 48 && code <= 57)
      ? String.fromCharCode(code)
      : code >= 112 && code <= 135
        ? 'F' + (code - 111)
        : shortcutKeys[code];
  if (!key) return '';
  let mask = 0;
  for (const vk of keys) mask |= modifierBits[vk] ?? 0;
  const tokens: string[] = [];
  if (mask & 0x11) tokens.push('Ctrl');
  if (mask & 0x22) tokens.push('Shift');
  if (mask & 0x44) tokens.push('Alt');
  if (mask & 0x88) tokens.push('Win');
  return normalizeAccelerator([...tokens, key].join('+'));
}
