import { afterEach, describe, expect, it, vi } from 'vitest';
import { h, render } from '@stencil/vitest';
import './gt-tooltip';

describe('shared tooltip behavior', () => {
  afterEach(() => {
    document.body.querySelectorAll('[data-gt-overlay]').forEach((node) => node.remove());
    vi.restoreAllMocks();
  });

  it('updates open content and removes only its own accessible description when disabled', async () => {
    const anchor = document.createElement('button');
    anchor.setAttribute('aria-describedby', 'existing-description');
    document.body.append(anchor);
    const { root, waitForChanges } = await render(
      <gt-tooltip anchor={anchor} content="First" open />
    );
    const tooltip = root as unknown as { content: string; disabled: boolean; open: boolean };
    const panel = document.querySelector('[data-gt-overlay="tooltip"] [role="tooltip"]');
    expect(anchor.getAttribute('aria-describedby')?.split(' ')).toContain(panel?.id);
    tooltip.content = 'Updated';
    await waitForChanges();
    expect(panel?.textContent).toBe('Updated');
    tooltip.disabled = true;
    await waitForChanges();
    expect(document.querySelector('[data-gt-overlay="tooltip"]')).toBeNull();
    expect(anchor.getAttribute('aria-describedby')).toBe('existing-description');
    root.remove();
    anchor.remove();
  });

  it('opens on keyboard focus and closes on Escape with complete cleanup', async () => {
    const { root, waitForChanges } = await render(
      <gt-tooltip content="Keyboard tip" delay={0}>
        <button>Trigger</button>
      </gt-tooltip>
    );
    root.querySelector('button')?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    await waitForChanges();
    expect(document.querySelector('[data-gt-overlay="tooltip"]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await waitForChanges();
    expect(document.querySelector('[data-gt-overlay="tooltip"]')).toBeNull();
    expect(root.querySelector('button')?.hasAttribute('aria-describedby')).toBe(false);
    root.remove();
  });

  it('flips and clamps external anchors and repositions on viewport changes', async () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 20,
      bottom: 20,
      width: 20,
      height: 20,
    } as DOMRect);
    const { root, waitForChanges } = await render(
      <gt-tooltip anchor={anchor} content="Tip" open />
    );
    const portal = document.querySelector<HTMLElement>('[data-gt-overlay="tooltip"]')!;
    const panel = portal.querySelector<HTMLElement>('[part="panel"]')!;
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ width: 100, height: 30 } as DOMRect);
    window.dispatchEvent(new Event('resize'));
    // At the top-left corner neither centered candidate fits; right exposes the most area.
    expect(panel.dataset.placement).toBe('right');
    expect(portal.style.left).toBe('28px');
    expect(portal.style.top).toBe('8px');
    vi.mocked(anchor.getBoundingClientRect).mockReturnValue({
      left: 0,
      top: 50,
      right: 20,
      bottom: 70,
      width: 20,
      height: 20,
    } as DOMRect);
    (root as unknown as { placement: string }).placement = 'right';
    await waitForChanges();
    expect(panel.dataset.placement).toBe('right');
    expect(portal.style.top).toBe('45px');
    root.remove();
    expect(document.querySelector('[data-gt-overlay="tooltip"]')).toBeNull();
    expect(anchor.hasAttribute('aria-describedby')).toBe(false);
    anchor.remove();
  });
});
