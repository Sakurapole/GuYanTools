import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { h, render } from '@stencil/vitest';

import './gt-button/gt-button';
import './gt-dialog/gt-dialog';
import './gt-field/gt-field';
import './gt-drawer/gt-drawer';
import './gt-tooltip/gt-tooltip';
import { computeOverlayPlacement } from '../utils/overlay-controller';

describe('overlay components', () => {
  afterEach(() => {
    document.body.querySelectorAll('[data-gt-overlay]').forEach((element) => element.remove());
    vi.unstubAllGlobals();
  });

  it('closes an open dialog on Escape and removes its portal', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(<gt-dialog open>Content</gt-dialog>);
    const openChange = spyOnEvent('gt-open-change');

    expect(document.body.querySelector('[data-gt-overlay="dialog"]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await waitForChanges();

    expect((root as unknown as { open: boolean }).open).toBe(false);
    expect(openChange).toHaveReceivedEventDetail({ open: false, reason: 'escape' });
    expect(document.body.querySelector('[data-gt-overlay="dialog"]')).toBeNull();
  });

  it('retains drawer content until its exit animation finishes', async () => {
    const { root, waitForChanges, spyOnEvent } = await render(<gt-drawer open>Details</gt-drawer>);
    const afterClose = spyOnEvent('gt-after-close');
    (root as unknown as { open: boolean }).open = false;
    await waitForChanges();
    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="drawer"]');
    expect(portal?.dataset.state).toBe('closing');
    expect(portal?.textContent).toContain('Details');
    const panel = portal?.querySelector('[part="panel"]');
    panel?.dispatchEvent(new Event('animationend', { bubbles: true }));
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="drawer"]')).toBeNull();
    expect(root.textContent).toContain('Details');
    expect(afterClose).toHaveReceivedEvent();
  });

  it('cancels pending drawer removal when reopened during exit', async () => {
    const { root, waitForChanges } = await render(<gt-drawer open>Details</gt-drawer>);
    const drawer = root as unknown as { open: boolean };
    drawer.open = false;
    await waitForChanges();
    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="drawer"]');
    expect(portal?.dataset.state).toBe('closing');
    drawer.open = true;
    await waitForChanges();
    portal
      ?.querySelector('[part="panel"]')
      ?.dispatchEvent(new Event('animationend', { bubbles: true }));
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="drawer"]')).toBe(portal);
    expect(portal?.dataset.state).not.toBe('closing');
    root.remove();
    expect(document.body.querySelector('[data-gt-overlay="drawer"]')).toBeNull();
  });

  it('removes a drawer immediately when reduced motion is requested', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { root, waitForChanges, spyOnEvent } = await render(<gt-drawer open>Details</gt-drawer>);
    const afterClose = spyOnEvent('gt-after-close');
    (root as unknown as { open: boolean }).open = false;
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="drawer"]')).toBeNull();
    expect(afterClose).toHaveReceivedEvent();
  });

  it('releases a closing drawer when no animationend event arrives', async () => {
    const { root, waitForChanges } = await render(<gt-drawer open>Details</gt-drawer>);
    (root as unknown as { open: boolean }).open = false;
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="drawer"]')).not.toBeNull();
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    expect(document.body.querySelector('[data-gt-overlay="drawer"]')).toBeNull();
    expect(root.textContent).toContain('Details');
  });

  it('keeps persistent drawers open when their mask is pressed', async () => {
    const { root, waitForChanges } = await render(
      <gt-drawer open persistent>
        Details
      </gt-drawer>
    );
    const mask = document.body.querySelector<HTMLElement>(
      '[data-gt-overlay="drawer"] [data-overlay-mask]'
    );

    mask?.click();
    await waitForChanges();

    expect((root as unknown as { open: boolean }).open).toBe(true);
  });

  it('keeps the dialog open when a nested control has consumed Escape', async () => {
    const { root } = await render(<gt-dialog open>Settings</gt-dialog>);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    escape.preventDefault();
    document.dispatchEvent(escape);
    expect((root as HTMLGtDialogElement).open).toBe(true);
    root.remove();
  });

  it('cycles through slotted shadow controls without tabbing into an inert preview', async () => {
    const { root, waitForChanges } = await render(
      <gt-dialog open>
        <div data-preview>
          <button>Preview</button>
        </div>
        <gt-field label="Type">
          <gt-button>Choose</gt-button>
        </gt-field>
        <gt-button>Save</gt-button>
      </gt-dialog>
    );
    await waitForChanges();
    const panel = document.querySelector('[data-gt-overlay="dialog"] [part="panel"]')!;
    panel.querySelector('[data-preview]')!.setAttribute('inert', '');
    const [first, last] = Array.from(panel.querySelectorAll('gt-button')).map((button) =>
      button.shadowRoot!.querySelector('button')!
    );
    // Stencil's mock DOM has no implicit tab index for native buttons.
    first.tabIndex = last.tabIndex = panel.querySelector('button')!.tabIndex = 0;
    const focusFirst = vi.spyOn(first, 'focus');
    const focusLast = vi.spyOn(last, 'focus');
    const tab = (target: Element, shiftKey = false) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          bubbles: true,
          composed: true,
          cancelable: true,
          shiftKey,
        })
      );
    tab(panel);
    expect(focusFirst).toHaveBeenCalledOnce();
    tab(first, true);
    expect(focusLast).toHaveBeenCalledOnce();
    tab(last);
    expect(focusFirst).toHaveBeenCalledTimes(2);
    root.remove();
  });

  it('prevents Tab from escaping an open dialog', async () => {
    await render(<gt-dialog open>Content</gt-dialog>);
    const tab = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab' });

    document.dispatchEvent(tab);

    expect(tab.defaultPrevented).toBe(true);
  });

  it('cleans up tooltip portals and flips constrained placements', async () => {
    const { root, waitForChanges } = await render(
      <gt-tooltip content="Tip" open>
        <button>Trigger</button>
      </gt-tooltip>
    );

    expect(document.body.querySelector('[data-gt-overlay="tooltip"]')).not.toBeNull();
    (root as unknown as { open: boolean }).open = false;
    await waitForChanges();

    expect(document.body.querySelector('[data-gt-overlay="tooltip"]')).toBeNull();
    expect(
      computeOverlayPlacement(
        'right',
        { left: 90, right: 100, top: 0, bottom: 10 },
        { width: 40, height: 20 },
        { width: 120, height: 100 }
      )
    ).toBe('left');
  });

  it('copies host --gt variables into the body portal without injecting CSS', async () => {
    const { root } = await render(
      <gt-dialog open style={{ '--gt-dialog-width': '42rem' }}>
        Content
      </gt-dialog>
    );
    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="dialog"]');

    expect(portal?.style.getPropertyValue('--gt-dialog-width')).toBe('42rem');
    expect(portal?.style.getPropertyValue('--gt-dialog-radius')).toBe('8px');
    expect(portal?.style.getPropertyValue('--gt-dialog-border-color')).toBe(
      'var(--ui-card-border, var(--gt-color-border))'
    );
    expect(portal?.style.getPropertyValue('--gt-dialog-background')).toBe(
      'var(--ui-surface-dialog, var(--gt-color-surface))'
    );
    expect(portal?.style.getPropertyValue('--gt-dialog-shadow')).toBe(
      'var(--ui-card-shadow, var(--gt-shadow-lg))'
    );
    expect(portal?.querySelector('[part="layer"]')).not.toBeNull();
    expect(portal?.querySelector('[part="panel"]')).not.toBeNull();
    expect(
      readFileSync(new URL('../utils/overlay-controller.ts', import.meta.url), 'utf8')
    ).not.toMatch(/innerHTML|<style/);
    expect(root.shadowRoot?.querySelector('[part="base"]')).not.toBeNull();
  });

  it('keeps select portals above drawer overlays', () => {
    const overlayController = readFileSync(
      new URL('../utils/overlay-controller.ts', import.meta.url),
      'utf8'
    );
    expect(overlayController).toContain(
      "'--gt-select-z-index': 'var(--ui-z-critical, var(--gt-z-overlay))'"
    );
  });
});
