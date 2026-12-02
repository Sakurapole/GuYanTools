import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { cssDeclarations, cssSelectors } from '../css-test-helpers';
import { h } from '@stencil/core';
import { render } from '@stencil/vitest';
import './gt-scrollbar';

describe('gt-scrollbar', () => {
  it('renders enabled axes and forwards viewport scroll events', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-scrollbar x={false} y>
        <div>Content</div>
      </gt-scrollbar>
    );
    const scroll = spyOnEvent('gt-scroll');
    const viewport = root.shadowRoot?.querySelector('[part="viewport"]') as HTMLElement;

    expect(root.shadowRoot?.querySelector('[part="rail-x"]')).toBeNull();
    expect(root.shadowRoot?.querySelector('[part="rail-y"]')).not.toBeNull();
    viewport.dispatchEvent(new Event('scroll'));
    await waitForChanges();
    expect(scroll).toHaveReceivedEventTimes(1);
  });

  it('keeps rails hidden at rest and makes hover opt-in independently of always-visible', () => {
    const css = readFileSync(new URL('./gt-scrollbar.css', import.meta.url), 'utf8');
    expect(cssDeclarations(css, '.rail')).toContainEqual(expect.objectContaining({ opacity: '0' }));
    expect(cssDeclarations(css, ':host(.is-scrolling) .rail')).toContainEqual(
      expect.objectContaining({ opacity: '1' })
    );
    expect(
      cssDeclarations(css, ':host([always-visible]:not([always-visible="false"])) .rail')
    ).toContainEqual(expect.objectContaining({ opacity: '1' }));
    expect(
      cssDeclarations(css, ':host([show-on-hover]:not([show-on-hover="false"]):hover) .rail')
    ).toContainEqual(expect.objectContaining({ opacity: '1' }));
    expect(cssSelectors(css).some((selector) => selector.includes(':focus'))).toBe(false);
    expect(cssDeclarations(css, ':host([show-on-hover="false"]) .rail')).toEqual([]);
  });

  it('hides 500ms after the last scroll even with a focused input and cancels the timer on disconnect', async () => {
    const { root } = await render(
      <gt-scrollbar showOnHover={false} alwaysVisible={false}>
        <input />
      </gt-scrollbar>
    );
    const viewport = root.shadowRoot?.querySelector('[part="viewport"]') as HTMLElement;
    root.querySelector('input')?.focus();
    vi.useFakeTimers();
    try {
      viewport.dispatchEvent(new Event('scroll'));
      expect(root.classList.contains('is-scrolling')).toBe(true);
      vi.advanceTimersByTime(499);
      expect(root.classList.contains('is-scrolling')).toBe(true);
      viewport.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(499);
      expect(root.classList.contains('is-scrolling')).toBe(true);
      vi.advanceTimersByTime(1);
      expect(root.classList.contains('is-scrolling')).toBe(false);
      viewport.dispatchEvent(new Event('scroll'));
      expect(root.classList.contains('is-scrolling')).toBe(true);
      root.remove();
      expect(root.classList.contains('is-scrolling')).toBe(false);
      vi.advanceTimersByTime(500);
      expect(root.classList.contains('is-scrolling')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exposes refresh and programmatic scrolling methods', async () => {
    const { root } = await render(<gt-scrollbar />);
    const component = root as unknown as {
      refresh: () => Promise<void>;
      scrollByPosition: (options: ScrollToOptions) => Promise<void>;
      scrollToPosition: (options: ScrollToOptions) => Promise<void>;
    };
    const viewport = root.shadowRoot?.querySelector('[part="viewport"]') as HTMLElement;
    const calls: Array<[string, ScrollToOptions]> = [];
    (viewport as unknown as { scrollBy: (options: ScrollToOptions) => void }).scrollBy = (
      options
    ) => {
      calls.push(['by', options]);
    };
    (viewport as unknown as { scrollTo: (options: ScrollToOptions) => void }).scrollTo = (
      options
    ) => {
      calls.push(['to', options]);
    };

    await expect(component.refresh()).resolves.toBeUndefined();
    await component.scrollByPosition({ top: 20 });
    await component.scrollToPosition({ left: 10 });
    expect(calls).toEqual([
      ['by', { top: 20 }],
      ['to', { left: 10 }],
    ]);
  });

  it('drags the horizontal thumb to scroll its viewport', async () => {
    const { root, waitForChanges } = await render(<gt-scrollbar x y={false} />);
    await waitForChanges();
    const viewport = root.shadowRoot?.querySelector('[part="viewport"]') as HTMLElement;
    const rail = root.shadowRoot?.querySelector('[part="rail-x"]') as HTMLElement;
    const thumb = root.shadowRoot?.querySelector('[part="thumb-x"]') as HTMLElement;
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 100 },
      scrollWidth: { configurable: true, value: 300 },
    });
    Object.defineProperties(rail, {
      clientWidth: { configurable: true, value: 100 },
    });
    Object.defineProperties(thumb, {
      offsetWidth: { configurable: true, value: 40 },
    });
    viewport.scrollLeft = 0;
    const capture = vi.fn();
    const release = vi.fn();
    thumb.setPointerCapture = capture;
    thumb.releasePointerCapture = release;
    const pointer = (type: string, clientX: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        button: { value: 0 },
        pointerId: { value: 7 },
        clientX: { value: clientX },
        clientY: { value: 0 },
      });
      return event;
    };

    thumb.dispatchEvent(pointer('pointerdown', 10));
    thumb.dispatchEvent(pointer('pointermove', 40));
    expect(viewport.scrollLeft).toBe(100);
    expect(capture).toHaveBeenCalledWith(7);
    thumb.dispatchEvent(pointer('pointerup', 40));
    expect(release).toHaveBeenCalledWith(7);
  });

  it('animates drawer wheel scrolling when smooth-wheel is enabled', async () => {
    const { root } = await render(<gt-scrollbar x={false} y smoothWheel />);
    const viewport = root.shadowRoot?.querySelector('[part="viewport"]') as HTMLElement;
    Object.defineProperties(viewport, {
      clientHeight: { configurable: true, value: 200 },
      scrollHeight: { configurable: true, value: 800 },
    });
    viewport.scrollTop = 0;
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});

    try {
      const wheel = new Event('wheel', { bubbles: true, cancelable: true, composed: true });
      Object.defineProperties(wheel, {
        deltaX: { value: 0 },
        deltaY: { value: 120 },
        deltaMode: { value: 0 },
      });
      viewport.dispatchEvent(wheel);
      expect(wheel.defaultPrevented).toBe(true);
      expect(viewport.scrollTop).toBe(0);
      frame?.(performance.now() + 200);
      expect(viewport.scrollTop).toBe(120);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
