import { describe, expect, it } from 'vitest';
import { h, render } from '@stencil/vitest';
import './gt-button/gt-button';
import './gt-icon-button/gt-icon-button';
describe('native action host API', () => {
  it('keeps HTMLElement.click callable while emitting semantic clicks from the native control', async () => {
    const { root: button, spyOnEvent: buttonEvents } = await render(<gt-button>Save</gt-button>);
    const { root: icon, spyOnEvent: iconEvents } = await render(<gt-icon-button label="Close" />);
    expect(typeof button.click).toBe('function');
    expect(typeof icon.click).toBe('function');
    const buttonClick = buttonEvents('gt-click');
    const iconClick = iconEvents('gt-click');
    button.shadowRoot?.querySelector('button')?.click();
    icon.shadowRoot?.querySelector('button')?.click();
    expect(buttonClick).toHaveReceivedEventDetail({ disabled: false });
    expect(iconClick).toHaveReceivedEventDetail({ disabled: false });
  });
});
