import { describe, expect, it } from 'vitest';
import { findUiControl } from './ui_control';

describe('public UI control access', () => {
  it('returns native controls and follows the published control part through hosts', () => {
    const native = document.createElement('textarea');
    const host = document.createElement('gt-textarea');
    host.attachShadow({ mode: 'open' }).append(native);
    expect(findUiControl(host)).toBeNull();
    native.setAttribute('part', 'control');
    expect(findUiControl(host)).toBe(native);
    expect(findUiControl(native)).toBe(native);
  });

  it('uses a composed event path when the browser retargets to a custom element', () => {
    const native = document.createElement('input');
    const host = document.createElement('gt-input');
    host.attachShadow({ mode: 'open' }).append(native);
    native.setAttribute('part', 'control');
    host.addEventListener('keydown', (event) => expect(findUiControl(event)).toBe(native));
    native.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
  });
});
