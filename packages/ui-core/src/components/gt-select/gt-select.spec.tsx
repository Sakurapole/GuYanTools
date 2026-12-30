import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { h, render } from '@stencil/vitest';

import './gt-select';
import '../gt-scrollbar/gt-scrollbar';
import '../gt-dialog/gt-dialog';

type SelectOption = { label: string; value: string | number; disabled?: boolean };

const options: SelectOption[] = [
  { label: '标准', value: 'standard' },
  { label: '紧凑', value: 'compact', disabled: true },
  { label: '高级', value: 'advanced' },
];

async function finishSelectExit(waitForChanges: () => Promise<void>): Promise<void> {
  const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="select"]');
  portal
    ?.querySelector('[part="panel"]')
    ?.dispatchEvent(new Event('animationend', { bubbles: true }));
  await waitForChanges();
}

describe('gt-select', () => {
  it('renders the selected label and emits a value detail when an option is chosen', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(
      <gt-select options={options} value="standard" placeholder="请选择" />
    );
    const change = spyOnEvent('gt-change');

    expect(root.shadowRoot?.querySelector('[part="label"]')?.textContent).toContain('标准');
    root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]')?.click();
    await waitForChanges();

    const advanced = document.body.querySelector<HTMLElement>(
      '[data-gt-overlay="select"] [role="option"][data-value="advanced"]'
    );
    expect(advanced).not.toBeNull();
    advanced?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitForChanges();

    expect(change).toHaveReceivedEventDetail({ value: 'advanced' });
    expect((root as unknown as { value: string }).value).toBe('advanced');
  });

  it('supports keyboard navigation, disabled options, Escape and body-level outside closing', async () => {
    const { root, spyOnEvent, waitForChanges } = await render(<gt-select options={options} />);
    const change = spyOnEvent('gt-change');
    const trigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');

    trigger?.focus();
    trigger?.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
        composed: true,
        cancelable: true,
      })
    );
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="select"]')).not.toBeNull();
    const currentTrigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    currentTrigger?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true })
    );
    await waitForChanges();
    const navigatedTrigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    navigatedTrigger?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true })
    );
    await waitForChanges();
    const finalTrigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    finalTrigger?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true })
    );
    await waitForChanges();
    expect(change).toHaveReceivedEventDetail({ value: 'advanced' });

    const reopenedTrigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    reopenedTrigger?.click();
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="select"]')).not.toBeNull();
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await waitForChanges();
    expect(
      document.body.querySelector<HTMLElement>('[data-gt-overlay="select"]')?.dataset.state
    ).toBe('closing');
    await finishSelectExit(waitForChanges);
    expect(document.body.querySelector('[data-gt-overlay="select"]')).toBeNull();

    const escapeTrigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    escapeTrigger?.click();
    await waitForChanges();
    const currentEscapeTrigger =
      root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    currentEscapeTrigger?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })
    );
    await waitForChanges();
    await finishSelectExit(waitForChanges);
    expect(document.body.querySelector('[data-gt-overlay="select"]')).toBeNull();
  });

  it('closes when the full-screen portal layer is clicked outside the panel', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]')?.click();
    await waitForChanges();

    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="select"]');
    const layer = portal?.querySelector<HTMLElement>('[part="layer"]');
    expect(layer).not.toBeNull();
    layer?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await waitForChanges();
    await finishSelectExit(waitForChanges);

    expect(document.body.querySelector('[data-gt-overlay="select"]')).toBeNull();
  });

  it('keeps the portal open when outside closing is disabled', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    (root as unknown as { closeOnOutside: boolean }).closeOnOutside = false;
    root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]')?.click();
    await waitForChanges();

    const layer = document.body.querySelector<HTMLElement>(
      '[data-gt-overlay="select"] [part="layer"]'
    );
    layer?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await waitForChanges();

    expect(document.body.querySelector('[data-gt-overlay="select"]')).not.toBeNull();
  });

  it('closes when a real external control is pressed outside the panel', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]')?.click();
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="select"]')).not.toBeNull();

    const external = document.createElement('button');
    external.type = 'button';
    external.textContent = '外部按钮';
    document.body.append(external);
    external.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    external.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
    external.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    await waitForChanges();
    external.remove();
    await finishSelectExit(waitForChanges);

    expect(document.body.querySelector('[data-gt-overlay="select"]')).toBeNull();
  });

  it('closes when clicking empty space inside a dialog that owns the select', async () => {
    const { root, waitForChanges } = await render(
      <gt-dialog open>
        <gt-select options={options} value="standard" />
      </gt-dialog>
    );
    await waitForChanges();

    const select = document.body.querySelector('gt-select');
    const trigger = select?.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    trigger?.click();
    await waitForChanges();
    expect(document.body.querySelector('[data-gt-overlay="select"]')).not.toBeNull();

    const dialogPanel = document.body.querySelector<HTMLElement>(
      '[data-gt-overlay="dialog"] .panel'
    );
    expect(dialogPanel).not.toBeNull();
    const emptySpace = document.createElement('div');
    dialogPanel?.append(emptySpace);
    emptySpace.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    emptySpace.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
    await waitForChanges();
    await finishSelectExit(waitForChanges);

    expect(document.body.querySelector('[data-gt-overlay="select"]')).toBeNull();
    root.remove();
  });

  it('exposes stable parts, size attributes and a fixed overlay contract', async () => {
    const { root } = await render(<gt-select options={options} size="sm" />);
    const css = readFileSync(new URL('./gt-select.css', import.meta.url), 'utf8');
    const overlayCss = readFileSync(
      new URL('../../styles/overlay-layer.css', import.meta.url),
      'utf8'
    );

    expect(root.shadowRoot?.querySelector('[part="base"]')).not.toBeNull();
    expect(root.shadowRoot?.querySelector('[part="trigger"]')).not.toBeNull();
    expect(root.shadowRoot?.querySelector('[part="label"]')).not.toBeNull();
    expect(root.shadowRoot?.querySelector('[part="label"]')?.hasAttribute('data-placeholder')).toBe(
      true
    );
    expect(root.getAttribute('size')).toBe('sm');
    expect(overlayCss).toContain("[data-gt-overlay='select']");
    expect(overlayCss).toContain('position: fixed;');
    expect(overlayCss).toContain("[data-gt-overlay='select'][data-animation='fade']");
    expect(overlayCss).toContain("[data-gt-overlay='select'][data-animation='slide']");
    expect(overlayCss).toContain("[data-gt-overlay='select'][data-animation='scale']");
    expect(overlayCss).toContain("[data-gt-overlay='select'][data-animation='slideScale']");
    expect(overlayCss).toContain('@container style(--gt-motion-preference: reduce)');
    expect(css).toContain('button {');
  });

  it('keeps a tall option list scrollable inside the viewport-bounded panel', async () => {
    const css = readFileSync(new URL('../../styles/overlay-layer.css', import.meta.url), 'utf8');

    expect(css).toMatch(
      /\[data-gt-overlay='select'\] \[part='panel'\][\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?max-height:\s*280px;/
    );
    expect(css).toMatch(
      /\[data-gt-overlay='select'\] \[part='body'\][\s\S]*?min-height:\s*0;[\s\S]*?flex:\s*1 1 auto;/
    );
  });

  it('makes slotted custom option content fill the option row', async () => {
    const css = readFileSync(new URL('../../styles/overlay-layer.css', import.meta.url), 'utf8');

    expect(css).toMatch(
      /\[data-gt-overlay='select'\] \[data-select-options\] \[part='option'\] > \[slot\^='option-'\][\s\S]*?display:\s*block;[\s\S]*?flex:\s*1 1 0;[\s\S]*?width:\s*100%;[\s\S]*?min-width:\s*0;/
    );
  });

  it('uses the shared overlay scrollbar without reserving content width', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]')?.click();
    await waitForChanges();

    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="select"]');
    const scrollbar = portal?.querySelector<HTMLElement>('[part="body"] > gt-scrollbar');
    const optionList = scrollbar?.querySelector('[data-select-options]');

    expect(scrollbar).not.toBeNull();
    expect((scrollbar as unknown as { x: boolean }).x).toBe(false);
    expect((scrollbar as unknown as { y: boolean }).y).toBe(true);
    expect((scrollbar as unknown as { showOnHover: boolean }).showOnHover).toBe(false);
    expect((scrollbar as unknown as { alwaysVisible: boolean }).alwaysVisible).toBe(false);
    expect((scrollbar as unknown as { size: number }).size).toBe(6);
    expect(optionList).not.toBeNull();
    expect(optionList?.querySelectorAll('[part="option"]')).toHaveLength(options.length);
    expect(scrollbar?.shadowRoot?.querySelector('[part="viewport"]')).not.toBeNull();
    expect(scrollbar?.style.flex).toBe('1 1 0');
    expect(scrollbar?.style.height).toBe('100%');
  });

  it('sizes short and long option lists without collapsing the scroll viewport', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    const trigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    if (trigger) {
      trigger.getBoundingClientRect = () =>
        ({
          x: 40,
          y: 100,
          top: 100,
          right: 160,
          bottom: 130,
          left: 40,
          width: 120,
          height: 30,
          toJSON: () => ({}),
        }) as DOMRect;
      trigger.click();
    }
    await waitForChanges();

    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="select"]');
    const panel = portal?.querySelector<HTMLElement>('[part="panel"]');
    const scrollbar = portal?.querySelector<HTMLElement>('[part="body"] > gt-scrollbar');
    const list = portal?.querySelector<HTMLElement>('[data-select-options]');
    if (!list) throw new Error('Select option list was not rendered');
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 70 });
    window.dispatchEvent(new Event('resize'));

    expect(panel?.style.height).toBe('70px');
    expect(scrollbar?.style.height).toBe('100%');
    expect(scrollbar?.style.flex).toBe('1 1 0');
    expect((scrollbar as unknown as { smoothWheel: boolean }).smoothWheel).toBe(true);

    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 500 });
    window.dispatchEvent(new Event('resize'));
    expect(panel?.style.height).toBe('280px');
  });

  it('keeps desktop sorting options above a low trigger after a clipped or scaled frame', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    const trigger = root.shadowRoot!.querySelector<HTMLButtonElement>('[part="trigger"]')!;
    const top = window.innerHeight - 252;
    trigger.getBoundingClientRect = () =>
      ({ left: 32, top, bottom: top + 34, width: 260, height: 34 }) as DOMRect;
    trigger.click();
    await waitForChanges();
    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="select"]')!;
    const panel = portal.querySelector<HTMLElement>('[part="panel"]')!;
    const list = panel.querySelector<HTMLElement>('[data-select-options]')!;
    // Previous framed height is smaller than the actual list of six sorting options.
    panel.getBoundingClientRect = () => ({ height: 196 }) as DOMRect;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 252 });
    for (const event of ['resize', 'resize', 'scroll']) {
      window.dispatchEvent(new Event(event));
      expect(panel.dataset.placement).toBe('top');
      expect(panel.style.height).toBe('252px');
      expect(Number.parseFloat(panel.style.top) + 252).toBeLessThanOrEqual(top - 6);
    }
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 84 });
    window.dispatchEvent(new Event('resize'));
    expect(panel.dataset.placement).toBe('bottom');
    expect(panel.style.height).toBe('84px');
  });

  it('repositions the body portal when a custom scrollbar emits gt-scroll', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    const trigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    let top = 100;
    if (trigger) {
      trigger.getBoundingClientRect = () =>
        ({
          x: 40,
          y: top,
          top,
          right: 160,
          bottom: top + 30,
          left: 40,
          width: 120,
          height: 30,
          toJSON: () => ({}),
        }) as DOMRect;
      trigger.click();
    }
    await waitForChanges();

    const panel = document.body
      .querySelector<HTMLElement>('[data-gt-overlay="select"]')
      ?.querySelector<HTMLElement>('[part="panel"]');
    expect(panel?.style.top).toBe('136px');

    top = 220;
    document.dispatchEvent(new Event('gt-scroll', { bubbles: true, composed: true }));
    expect(panel?.style.top).toBe('256px');
  });

  it('keeps the listbox mounted until its exit animation finishes', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]')?.click();
    await waitForChanges();

    root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]')?.click();
    await waitForChanges();

    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="select"]');
    expect(portal?.dataset.state).toBe('closing');
    expect(portal?.querySelector('[data-select-options]')).not.toBeNull();

    portal
      ?.querySelector('[part="panel"]')
      ?.dispatchEvent(new Event('animationend', { bubbles: true }));
    await waitForChanges();

    expect(document.body.querySelector('[data-gt-overlay="select"]')).toBeNull();
  });

  it('cancels the exit transition when reopened', async () => {
    const { root, waitForChanges } = await render(<gt-select options={options} />);
    const trigger = root.shadowRoot?.querySelector<HTMLButtonElement>('[part="trigger"]');
    trigger?.click();
    await waitForChanges();
    const portal = document.body.querySelector<HTMLElement>('[data-gt-overlay="select"]');

    trigger?.click();
    await waitForChanges();
    expect(portal?.dataset.state).toBe('closing');

    trigger?.click();
    await waitForChanges();
    portal
      ?.querySelector('[part="panel"]')
      ?.dispatchEvent(new Event('animationend', { bubbles: true }));
    await waitForChanges();

    expect(document.body.querySelector('[data-gt-overlay="select"]')).toBe(portal);
    expect(portal?.dataset.state).toBeUndefined();
    expect(portal?.querySelector('[data-select-options]')).not.toBeNull();
  });
});
