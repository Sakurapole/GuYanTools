import { afterEach, describe, expect, it, vi } from 'vitest';
import { h, render } from '@stencil/vitest';

import './gt-menu/gt-menu';
import './gt-menu-item/gt-menu-item';
import './gt-menu-divider/gt-menu-divider';
import './gt-disclosure/gt-disclosure';
import './gt-popup-surface/gt-popup-surface';

describe('menu primitives', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.querySelectorAll('[data-gt-overlay]').forEach((element) => element.remove());
  });

  it('opens a body-level menu, exposes menu semantics, and closes from outside or Escape', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-menu visible x={120} y={160}>
        <gt-menu-item>
          <span slot="icon">I</span>打开
        </gt-menu-item>
        <gt-menu-divider />
        <gt-menu-item disabled>不可用</gt-menu-item>
      </gt-menu>
    );
    const close = spyOnEvent('gt-close');

    await waitForChanges();
    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="menu"]');
    expect(portal).not.toBeNull();
    const panel = portal?.querySelector<HTMLElement>('[part="panel"]');
    expect(panel).not.toBeNull();
    expect(panel?.style.position).toBe('fixed');
    expect(portal?.querySelector('[role="menu"]')).not.toBeNull();
    expect(
      portal?.querySelector('gt-menu-item')?.shadowRoot?.querySelector('[role="menuitem"]')
    ).not.toBeNull();
    expect(portal?.querySelector('[role="separator"]')).not.toBeNull();
    expect(
      portal
        ?.querySelectorAll('gt-menu-item')[1]
        ?.shadowRoot?.querySelector('[role="menuitem"][aria-disabled="true"]')
    ).not.toBeNull();

    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await waitForChanges();
    expect(close).toHaveReceivedEvent();
    expect(document.body.querySelector('[data-gt-overlay="menu"]')).toBeNull();

    root.setAttribute('visible', '');
    await waitForChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="menu"]')).toBeNull();
  });

  it('treats a menu portal layer click as outside the panel', async () => {
    const { waitForChanges } = await render(
      <gt-menu visible x={120} y={160}>
        <gt-menu-item>打开</gt-menu-item>
      </gt-menu>
    );
    await waitForChanges();
    document.body
      .querySelector<HTMLElement>('[data-gt-overlay="menu"] [part="layer"]')
      ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="menu"]')).toBeNull();
  });

  it('keeps a single branch open across portals and closes all levels from outside', async () => {
    const { root, waitForChanges } = await render(
      <gt-menu visible>
        <gt-menu-item>
          其他
          <gt-menu slot="submenu">
            <gt-menu-item>
              更多
              <gt-menu slot="submenu">
                <gt-menu-item>叶子</gt-menu-item>
              </gt-menu>
            </gt-menu-item>
          </gt-menu>
        </gt-menu-item>
        <gt-menu-item disabled>
          禁用
          <gt-menu slot="submenu">
            <gt-menu-item>不可达</gt-menu-item>
          </gt-menu>
        </gt-menu-item>
      </gt-menu>
    );
    await waitForChanges();
    const panels = () => document.body.querySelectorAll<HTMLElement>('[role="menu"]');
    const trigger = panels()[0].querySelector('gt-menu-item')!;
    const button = trigger.shadowRoot!.querySelector('button')!;
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await waitForChanges();
    expect(panels()).toHaveLength(2);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const next = panels()[1].querySelector('gt-menu-item')!;
    next.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    next.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await waitForChanges();
    expect(panels()).toHaveLength(3);
    expect(panels()[2].textContent).toContain('叶子');

    const disabled = panels()[0].querySelector('gt-menu-item[disabled]')!;
    disabled.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await waitForChanges();
    expect(panels()).toHaveLength(1);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(disabled.shadowRoot!.querySelector('[part="arrow"]')).not.toBeNull();
    trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await waitForChanges();
    expect(panels()).toHaveLength(2);
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await waitForChanges();
    expect(panels()).toHaveLength(0);
    expect(root.querySelectorAll('gt-menu-item')).toHaveLength(5);
  });

  it('uses a parent click for expansion only, then closes once after a leaf action', async () => {
    const { root, waitForChanges } = await render(
      <gt-menu visible>
        <gt-menu-item>
          其他
          <gt-menu slot="submenu">
            <gt-menu-item>打开</gt-menu-item>
          </gt-menu>
        </gt-menu-item>
      </gt-menu>
    );
    await waitForChanges();
    const parent = document.body.querySelector('[role="menu"] gt-menu-item')!;
    const leaf = parent.querySelector('gt-menu-item')!;
    const action = vi.fn();
    const close = vi.fn();
    parent.addEventListener('gt-click', action);
    leaf.addEventListener('gt-click', action);
    root.addEventListener('gt-close', close);
    parent.shadowRoot!.querySelector('button')!.click();
    await waitForChanges();
    expect(action).not.toHaveBeenCalled();
    expect(document.body.querySelectorAll('[role="menu"]')).toHaveLength(2);
    leaf.shadowRoot!.querySelector('button')!.click();
    await waitForChanges();
    expect(action).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(document.body.querySelectorAll('[role="menu"]')).toHaveLength(0);
  });

  it('enters and exits submenus with the keyboard before Escape dismisses the root', async () => {
    const { waitForChanges } = await render(
      <gt-menu visible>
        <gt-menu-item>
          工具
          <gt-menu slot="submenu">
            <gt-menu-item disabled>不可用</gt-menu-item>
            <gt-menu-item>打开</gt-menu-item>
          </gt-menu>
        </gt-menu-item>
      </gt-menu>
    );
    await waitForChanges();
    const trigger = document.body.querySelector('[role="menu"] gt-menu-item')!;
    const press = async (key: string) => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await waitForChanges();
      return document.body.querySelectorAll('[role="menu"]').length;
    };
    expect(await press('ArrowRight')).toBe(2);
    expect(await press('ArrowLeft')).toBe(1);
    expect(await press('ArrowRight')).toBe(2);
    expect(await press('Escape')).toBe(1);
    expect(await press('Escape')).toBe(0);
  });

  it('keeps the menu instance context in resize and portal reposition callbacks', async () => {
    let resizeCallback: (() => void) | undefined;
    class ResizeObserverStub {
      constructor(callback: () => void) {
        resizeCallback = callback;
      }

      observe(): void {}

      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);

    const { root, waitForChanges } = await render(
      <gt-menu visible x={120} y={160}>
        <gt-menu-item>打开</gt-menu-item>
      </gt-menu>
    );
    await waitForChanges();

    expect(() => resizeCallback?.()).not.toThrow();
    expect(() => {
      document.body
        .querySelector<HTMLElement>('[data-gt-overlay="menu"]')
        ?.dispatchEvent(new Event('gt-overlay-reposition'));
    }).not.toThrow();

    root.remove();
  });

  it('renders disclosure state and emits toggle changes', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-disclosure title="更多信息">
        <span>内容</span>
      </gt-disclosure>
    );
    const toggle = spyOnEvent('gt-open-change');
    const summary = root.shadowRoot?.querySelector<HTMLElement>('summary');

    expect(root.shadowRoot?.querySelector('[part="base"]')).not.toBeNull();
    expect(root.shadowRoot?.querySelector('[part="body"]')?.hasAttribute('hidden')).toBe(true);
    summary?.click();
    await waitForChanges();
    expect(toggle).toHaveReceivedEventDetail({ open: true });
  });

  it('supports popup surface variants, dimensions, and outside-close contract', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-popup-surface modelValue variant="floating" width="240px" panelClass="test-panel">
        <span>浮层内容</span>
      </gt-popup-surface>
    );
    const change = spyOnEvent('gt-open-change');

    await waitForChanges();
    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="popup"]');
    const panel = portal?.querySelector<HTMLElement>('[part="panel"]');
    expect(portal?.dataset.variant).toBe('floating');
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.classList.contains('test-panel')).toBe(true);
    expect(panel?.style.width).toBe('240px');

    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await waitForChanges();
    expect(change).toHaveReceivedEventDetail({ open: false, reason: 'outside' });
  });

  it('treats a floating popup portal layer click as outside the panel', async () => {
    const { waitForChanges } = await render(
      <gt-popup-surface modelValue variant="floating">
        <span>浮层内容</span>
      </gt-popup-surface>
    );
    await waitForChanges();
    document.body
      .querySelector<HTMLElement>('[data-gt-overlay="popup"] [part="layer"]')
      ?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="popup"]')).toBeNull();
  });
});
