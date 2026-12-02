import { cssDeclarations, cssSelectors } from './css-test-helpers';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { h, render } from '@stencil/vitest';

import './gt-button/gt-button';
import './gt-card/gt-card';
import './gt-empty-state/gt-empty-state';
import './gt-field/gt-field';
import './gt-icon-button/gt-icon-button';
import './gt-state-card/gt-state-card';

describe('action and feedback components', () => {
  it('emits a composed click detail from a native button', async () => {
    const { root, spyOnEvent } = await render(<gt-button variant="primary">Save</gt-button>);
    const click = spyOnEvent('gt-click');

    root.shadowRoot?.querySelector('button')?.click();

    expect(click).toHaveReceivedEventDetail({ disabled: false });
  });

  it('provides an accessible name for icon buttons', async () => {
    const { root } = await render(<gt-icon-button label="Close panel" />);

    expect(root.shadowRoot?.querySelector('button')?.getAttribute('aria-label')).toBe(
      'Close panel'
    );
    expect(root.getAttribute('label')).toBe('Close panel');
  });

  it('uses the icon button color for slotted SVGs without an explicit fill', () => {
    expect(
      cssDeclarations(
        readFileSync(new URL('./gt-icon-button/gt-icon-button.css', import.meta.url), 'utf8'),
        '::slotted(svg:not([fill]))'
      )
    ).toContainEqual(expect.objectContaining({ fill: 'currentColor' }));
  });

  it('hides the empty default label for prefix-only icon buttons', async () => {
    const { root, waitForChanges } = await render(
      <gt-button aria-label="卡片布局">
        <span slot="prefix">+</span>
      </gt-button>
    );
    await waitForChanges();
    expect(root.shadowRoot?.querySelector('[part="label"]')?.hasAttribute('hidden')).toBe(true);
    expect(root.shadowRoot?.querySelector('.suffix')?.hasAttribute('hidden')).toBe(true);
  });

  it('matches desktop Button geometry without duplicating its visual surface', async () => {
    const { root: plainButton } = await render(<gt-button>Save</gt-button>);
    const { root: decoratedButton } = await render(
      <gt-button>
        <span slot="prefix">+</span>Save<span slot="suffix">!</span>
      </gt-button>
    );
    const buttonCss = readFileSync(new URL('./gt-button/gt-button.css', import.meta.url), 'utf8');

    expect(plainButton.shadowRoot?.querySelector('.prefix')?.hasAttribute('hidden')).toBe(true);
    expect(plainButton.shadowRoot?.querySelector('.suffix')?.hasAttribute('hidden')).toBe(true);
    expect(decoratedButton.shadowRoot?.querySelector('.prefix')?.hasAttribute('hidden')).toBe(
      false
    );
    expect(decoratedButton.shadowRoot?.querySelector('.suffix')?.hasAttribute('hidden')).toBe(
      false
    );
    expect(cssDeclarations(buttonCss)).toContainEqual(
      expect.objectContaining({
        'min-height': 'var(--ui-control-height-md, var(--gt-control-height-md))',
      })
    );
    expect(cssDeclarations(buttonCss)).toContainEqual(
      expect.objectContaining({ 'border-radius': 'var(--ui-radius-sm, var(--gt-radius-sm))' })
    );
    expect(cssSelectors(buttonCss)).toContain(':host([variant="secondary"])');
    expect(cssDeclarations(buttonCss)).toContainEqual(
      expect.objectContaining({ '--gt-button-shadow': 'var(--ui-button-secondary-shadow, none)' })
    );
    expect(cssDeclarations(buttonCss)).not.toContainEqual(
      expect.objectContaining({ 'box-shadow': 'inherit' })
    );
    expect(cssDeclarations(buttonCss)).not.toContainEqual(
      expect.objectContaining({ transform: 'inherit' })
    );
    expect(cssDeclarations(buttonCss, 'button:disabled')).toContainEqual(
      expect.objectContaining({ cursor: 'inherit' })
    );
    expect(cssDeclarations(buttonCss)).toContainEqual(
      expect.objectContaining({ 'font-family': 'var(--ui-font-family, var(--gt-font-family))' })
    );
    expect(cssDeclarations(buttonCss)).toContainEqual(
      expect.objectContaining({
        height: 'var(--ui-control-height-md, var(--gt-control-height-md))',
      })
    );
    expect(cssDeclarations(buttonCss, ':host([size="sm"])')).toContainEqual(
      expect.objectContaining({
        height: 'var(--ui-control-height-sm, var(--gt-control-height-sm))',
      })
    );
    expect(cssDeclarations(buttonCss, 'button')).toContainEqual(
      expect.objectContaining({ appearance: 'none', display: 'flex' })
    );
    expect(cssDeclarations(buttonCss)).toContainEqual(expect.objectContaining({ height: '100%' }));
    expect(cssDeclarations(buttonCss, '.label')).toContainEqual(
      expect.objectContaining({
        display: 'inline-flex',
        'align-items': 'center',
        'justify-content': 'center',
      })
    );
  });

  it('matches desktop IconButton geometry without duplicating its visual surface', async () => {
    const { root: iconOnlyButton } = await render(<gt-icon-button />);
    const { root: labeledButton } = await render(
      <gt-icon-button label="Add item">+</gt-icon-button>
    );
    const iconButtonCss = readFileSync(
      new URL('./gt-icon-button/gt-icon-button.css', import.meta.url),
      'utf8'
    );

    expect(iconOnlyButton.shadowRoot?.querySelector('[part="icon"]')?.hasAttribute('hidden')).toBe(
      true
    );
    expect(labeledButton.shadowRoot?.querySelector('[part="icon"]')?.hasAttribute('hidden')).toBe(
      false
    );
    expect(cssDeclarations(iconButtonCss, ':host')).toContainEqual(
      expect.objectContaining({ display: 'inline-block' })
    );
    expect(cssDeclarations(iconButtonCss)).toContainEqual(
      expect.objectContaining({ width: 'var(--gt-icon-button-size, 34px)' })
    );
    expect(cssDeclarations(iconButtonCss, ':host([size="sm"]:not([label]))')).toContainEqual(
      expect.objectContaining({
        width: 'var(--gt-icon-button-size, 28px)',
        height: 'var(--gt-icon-button-size, 28px)',
      })
    );
    expect(cssDeclarations(iconButtonCss, ':host([size="lg"]:not([label]))')).toContainEqual(
      expect.objectContaining({
        width: 'var(--gt-icon-button-size, 40px)',
        height: 'var(--gt-icon-button-size, 40px)',
      })
    );
    expect(cssDeclarations(iconButtonCss)).toContainEqual(
      expect.objectContaining({ 'border-radius': 'var(--ui-radius-sm, var(--gt-radius-sm))' })
    );
    expect(cssDeclarations(iconButtonCss)).toContainEqual(
      expect.objectContaining({ 'font-family': 'var(--ui-font-family, var(--gt-font-family))' })
    );
    expect(cssDeclarations(iconButtonCss)).toContainEqual(
      expect.objectContaining({
        '--gt-icon-button-shadow': 'var(--ui-button-primary-shadow, none)',
      })
    );
    expect(cssDeclarations(iconButtonCss, ':host(:has(button:focus-visible))')).toContainEqual(
      expect.objectContaining({ 'box-shadow': 'var(--ui-focus-ring, var(--gt-focus-ring))' })
    );
    expect(cssDeclarations(iconButtonCss)).not.toContainEqual(
      expect.objectContaining({ background: 'inherit' })
    );
    expect(cssDeclarations(iconButtonCss)).not.toContainEqual(
      expect.objectContaining({ 'box-shadow': 'inherit' })
    );
    expect(cssDeclarations(iconButtonCss)).not.toContainEqual(
      expect.objectContaining({ transform: 'inherit' })
    );
    expect(cssDeclarations(iconButtonCss, 'button')).toContainEqual(
      expect.objectContaining({ color: 'inherit', font: 'inherit' })
    );
    expect(cssDeclarations(iconButtonCss, 'button:disabled')).toContainEqual(
      expect.objectContaining({ cursor: 'inherit' })
    );
  });

  it('exposes stable parts and CSS variables for action controls', async () => {
    const { root: button } = await render(<gt-button>Save</gt-button>);
    const { root: iconButton } = await render(<gt-icon-button label="Close" />);

    expect(button.shadowRoot?.querySelector('[part="base"]')).not.toBeNull();
    expect(button.shadowRoot?.querySelector('[part="label"]')).not.toBeNull();
    expect(iconButton.shadowRoot?.querySelector('[part="base"]')).not.toBeNull();
    expect(iconButton.shadowRoot?.querySelector('[part="icon"]')).not.toBeNull();
    expect(
      readFileSync(new URL('./gt-button/gt-button.contract.ts', import.meta.url), 'utf8')
    ).toContain("'--gt-button-background'");
    expect(
      readFileSync(new URL('./gt-icon-button/gt-icon-button.contract.ts', import.meta.url), 'utf8')
    ).toContain("'--gt-icon-button-size'");
  });

  it('preserves Card variants and Field label associations', async () => {
    const { root: card } = await render(<gt-card variant="elevated">Content</gt-card>);
    const { root: field } = await render(<gt-field label="Plugin name" htmlFor="plugin-name" />);

    expect(card.shadowRoot?.querySelector('article')?.dataset.variant).toBe('elevated');
    expect(field.shadowRoot?.querySelector('label')?.htmlFor).toBe('plugin-name');
    expect(card.shadowRoot?.querySelector('[part="base"]')).not.toBeNull();
    expect(card.shadowRoot?.querySelector('[part="body"]')).not.toBeNull();
    expect(field.shadowRoot?.querySelector('[part="label"]')).not.toBeNull();
    expect(field.shadowRoot?.querySelector('[part="body"]')).not.toBeNull();
    expect(field.shadowRoot?.querySelector('[part="meta"]')).not.toBeNull();
    expect(
      readFileSync(new URL('./gt-field/gt-field.contract.ts', import.meta.url), 'utf8')
    ).toContain("'required'");
    expect(
      readFileSync(new URL('./gt-field/gt-field.contract.ts', import.meta.url), 'utf8')
    ).toContain("'meta'");
  });

  it('matches desktop Field conditional regions, slot precedence, and layout spacing', async () => {
    const { root: emptyField } = await render(
      <gt-field>
        <input />
      </gt-field>
    );
    const { root: slottedField } = await render(
      <gt-field required htmlFor="plugin-name">
        <span slot="label">Plugin name</span>
        <input />
        <span slot="error">Use a unique name</span>
        <span slot="hint">Shown in the catalog</span>
      </gt-field>
    );
    const fieldCss = readFileSync(new URL('./gt-field/gt-field.css', import.meta.url), 'utf8');

    expect(emptyField.shadowRoot?.querySelector('[part="label"]')?.hasAttribute('hidden')).toBe(
      true
    );
    expect(emptyField.shadowRoot?.querySelector('[part="meta"]')?.hasAttribute('hidden')).toBe(
      true
    );
    expect(slottedField.shadowRoot?.querySelector('[part="label"]')?.getAttribute('for')).toBe(
      'plugin-name'
    );
    expect(slottedField.shadowRoot?.querySelector('[part="required"]')).not.toBeNull();
    expect(
      slottedField.shadowRoot
        ?.querySelector('slot[name="error"]')
        ?.parentElement?.hasAttribute('hidden')
    ).toBe(false);
    expect(
      slottedField.shadowRoot
        ?.querySelector('slot[name="hint"]')
        ?.parentElement?.hasAttribute('hidden')
    ).toBe(true);
    expect(cssDeclarations(fieldCss)).toContainEqual(
      expect.objectContaining({ 'font-family': 'var(--ui-font-family, var(--gt-font-family))' })
    );
    expect(cssDeclarations(fieldCss)).toContainEqual(
      expect.objectContaining({ gap: 'var(--gt-space-md) var(--gt-space-lg)' })
    );
    expect(cssDeclarations(fieldCss)).toContainEqual(
      expect.objectContaining({ 'font-size': '0.78rem' })
    );
    expect(
      cssDeclarations(fieldCss, '.field-label[hidden], .meta[hidden], .slot[hidden]')
    ).toContainEqual(expect.objectContaining({ display: 'none' }));
  });

  it('matches the desktop Input height inside a Field', () => {
    const inputCss = readFileSync(new URL('./gt-input/gt-input.css', import.meta.url), 'utf8');

    expect(cssDeclarations(inputCss)).toContainEqual(
      expect.objectContaining({
        'min-height': 'var(--ui-control-height-md, var(--gt-control-height-md))',
      })
    );
    expect(cssDeclarations(inputCss, ':host')).toContainEqual(
      expect.objectContaining({
        height: 'var(--ui-control-height-md, var(--gt-control-height-md))',
      })
    );
    expect(cssDeclarations(inputCss)).toContainEqual(
      expect.objectContaining({ height: 'auto', 'min-height': '0', 'align-self': 'center' })
    );
    expect(cssDeclarations(inputCss)).toContainEqual(expect.objectContaining({ height: '100%' }));
    expect(cssDeclarations(inputCss)).toContainEqual(
      expect.objectContaining({
        'box-shadow':
          'inset 0 0 0 var(--ui-border-width-thin, 1px) var(--gt-input-border-color, var(--ui-input-border, var(--gt-color-border)))',
      })
    );
    expect(cssDeclarations(inputCss)).toContainEqual(
      expect.objectContaining({ 'font-size': 'var(--ui-input-font-size-md, 0.95rem)' })
    );
    expect(cssDeclarations(inputCss)).toContainEqual(
      expect.objectContaining({ 'line-height': '1.4' })
    );
    expect(cssDeclarations(inputCss, ':host([size="sm"])')).toContainEqual(
      expect.objectContaining({
        'min-height': 'var(--ui-control-height-sm, var(--gt-control-height-sm))',
        height: 'var(--ui-control-height-sm, var(--gt-control-height-sm))',
      })
    );
    expect(cssDeclarations(inputCss, ':host([size="lg"])')).toContainEqual(
      expect.objectContaining({
        'min-height': 'var(--ui-control-height-lg, var(--gt-control-height-lg))',
        height: 'var(--ui-control-height-lg, var(--gt-control-height-lg))',
      })
    );
    expect(cssDeclarations(inputCss, ':host([size="sm"]) input')).toContainEqual(
      expect.objectContaining({ 'padding-block': 'var(--ui-control-padding-y-sm, 7px)' })
    );
    expect(cssDeclarations(inputCss, ':host([size="lg"]) input')).toContainEqual(
      expect.objectContaining({ 'padding-block': 'var(--ui-control-padding-y-lg, 12px)' })
    );
  });

  it('supports the desktop Card bordered compatibility prop', async () => {
    const { root: card } = await render(
      <gt-card {...({ bordered: false } as { bordered: boolean })}>Content</gt-card>
    );

    expect(card.hasAttribute('bordered')).toBe(false);
    expect(
      cssDeclarations(
        readFileSync(new URL('./gt-card/gt-card.css', import.meta.url), 'utf8'),
        ':host(:not([bordered]))'
      )
    ).toContainEqual(expect.objectContaining({ border: '0' }));
  });

  it('does not allocate empty header and footer sections', async () => {
    const { root: plainCard } = await render(<gt-card>Content</gt-card>);
    const { root: structuredCard } = await render(
      <gt-card>
        <div slot="header">Header</div>
        <div slot="footer">Footer</div>
      </gt-card>
    );

    expect(plainCard.shadowRoot?.querySelector('header')?.hasAttribute('hidden')).toBe(true);
    expect(plainCard.shadowRoot?.querySelector('footer')?.hasAttribute('hidden')).toBe(true);
    expect(structuredCard.shadowRoot?.querySelector('header')?.hasAttribute('hidden')).toBe(false);
    expect(structuredCard.shadowRoot?.querySelector('footer')?.hasAttribute('hidden')).toBe(false);
  });

  it('keeps a fixed-height card body available for absolutely positioned content', () => {
    const css = readFileSync(new URL('./gt-card/gt-card.css', import.meta.url), 'utf8');

    expect(cssDeclarations(css, 'article')).toContainEqual(
      expect.objectContaining({ display: 'flex', 'flex-direction': 'column', height: '100%' })
    );
    expect(cssDeclarations(css, '[part="body"]')).toContainEqual(
      expect.objectContaining({ flex: '1', 'min-height': '0' })
    );
  });

  it('lets inherited public variables override component defaults', () => {
    const buttonCss = readFileSync(new URL('./gt-button/gt-button.css', import.meta.url), 'utf8');
    const cardCss = readFileSync(new URL('./gt-card/gt-card.css', import.meta.url), 'utf8');
    const inputCss = readFileSync(new URL('./gt-input/gt-input.css', import.meta.url), 'utf8');

    expect(cssDeclarations(buttonCss)).toContainEqual(
      expect.objectContaining({
        background: 'var(--gt-button-background, var(--gt-color-surface-muted))',
      })
    );
    expect(cssDeclarations(cardCss)).toContainEqual(
      expect.objectContaining({
        background: 'var(--gt-card-background, var(--ui-card-bg, var(--gt-color-surface)))',
      })
    );
    expect(cssDeclarations(cardCss)).toContainEqual(
      expect.objectContaining({
        'box-shadow': 'var(--ui-card-shadow, var(--gt-card-shadow, var(--gt-shadow-sm)))',
      })
    );
    expect(cssDeclarations(inputCss)).toContainEqual(
      expect.objectContaining({
        background: 'var(--gt-input-background, var(--ui-input-bg, var(--gt-color-surface)))',
      })
    );
  });

  it('uses desktop radius tokens before framework defaults', () => {
    const cardCss = readFileSync(new URL('./gt-card/gt-card.css', import.meta.url), 'utf8');

    expect(cssDeclarations(cardCss)).toContainEqual(
      expect.objectContaining({ 'border-radius': 'var(--ui-radius-md, var(--gt-radius-md))' })
    );
    expect(cssDeclarations(cardCss, ':host([radius="sm"])')).toContainEqual(
      expect.objectContaining({ 'border-radius': 'var(--ui-radius-sm, var(--gt-radius-sm))' })
    );
    expect(cssDeclarations(cardCss, ':host([radius="lg"])')).toContainEqual(
      expect.objectContaining({ 'border-radius': 'var(--ui-radius-lg, var(--gt-radius-lg))' })
    );
  });

  it('draws Card shadows only once on the host across interaction states', () => {
    const cardCss = readFileSync(new URL('./gt-card/gt-card.css', import.meta.url), 'utf8');

    expect(cssDeclarations(cardCss)).not.toContainEqual(
      expect.objectContaining({ 'box-shadow': 'inherit' })
    );
    expect(cssDeclarations(cardCss, ':host([hoverable]), :host([interactive])')).toContainEqual(
      expect.objectContaining({ transition: expect.stringMatching(/^transform(?:\s|$)/) })
    );
    expect(
      cssDeclarations(cardCss, ':host([hoverable]):hover, :host([interactive]):hover')
    ).toContainEqual(
      expect.objectContaining({
        transform: 'translateY(-1px)',
        'box-shadow': 'var(--ui-card-shadow-hover, var(--gt-shadow-md))',
      })
    );
    expect(cssDeclarations(cardCss, ':host([interactive]):has(:focus-visible)')).toContainEqual(
      expect.objectContaining({
        'box-shadow': 'var(--gt-focus-ring), var(--ui-card-shadow-hover, var(--gt-shadow-md))',
      })
    );
  });

  it('projects named icon and action slots for feedback components', async () => {
    const { root: emptyState } = await render(
      <gt-empty-state title="Nothing here">
        <span slot="icon">I</span>
        <button slot="actions">Create</button>
      </gt-empty-state>
    );
    const { root: stateCard } = await render(
      <gt-state-card state="error">
        <span slot="icon">!</span>
        <button slot="actions">Retry</button>
      </gt-state-card>
    );

    expect(emptyState.shadowRoot?.querySelector('slot[name="icon"]')).not.toBeNull();
    expect(emptyState.shadowRoot?.querySelector('slot[name="actions"]')).not.toBeNull();
    expect(stateCard.shadowRoot?.querySelector('slot[name="icon"]')).not.toBeNull();
    expect(stateCard.shadowRoot?.querySelector('slot[name="actions"]')).not.toBeNull();
    expect(emptyState.shadowRoot?.querySelector('[part="base"]')).not.toBeNull();
    expect(stateCard.shadowRoot?.querySelector('[part="base"]')).not.toBeNull();
  });

  it('matches legacy EmptyState optional content geometry and typography', async () => {
    const { root: emptyState } = await render(
      <gt-empty-state title="Nothing here" description="No items yet" />
    );
    const { root: populatedState } = await render(
      <gt-empty-state title="Nothing here">
        <span slot="icon">I</span>
        <button slot="actions">Create</button>
      </gt-empty-state>
    );
    const css = readFileSync(
      new URL('./gt-empty-state/gt-empty-state.css', import.meta.url),
      'utf8'
    );

    expect(emptyState.shadowRoot?.querySelector('[part="icon"]')?.hasAttribute('hidden')).toBe(
      true
    );
    expect(emptyState.shadowRoot?.querySelector('[part="actions"]')?.hasAttribute('hidden')).toBe(
      true
    );
    expect(populatedState.shadowRoot?.querySelector('[part="icon"]')?.hasAttribute('hidden')).toBe(
      false
    );
    expect(
      populatedState.shadowRoot?.querySelector('[part="actions"]')?.hasAttribute('hidden')
    ).toBe(false);
    expect(cssDeclarations(css, ':host')).toContainEqual(
      expect.objectContaining({
        display: 'block',
        color: 'var(--gt-empty-state-color, var(--ui-text-muted, var(--gt-color-text-muted)))',
        'font-family': 'var(--ui-font-family, var(--gt-font-family))',
      })
    );
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ 'box-sizing': 'border-box', width: '36px', height: '36px' })
    );
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ 'border-radius': 'var(--ui-radius-sm, var(--gt-radius-sm))' })
    );
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ background: 'var(--ui-surface-overlay, var(--gt-color-overlay))' })
    );
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ 'font-size': '0.92rem' })
    );
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ 'font-size': '0.82rem', 'line-height': '1.55' })
    );
  });

  it('does not reserve space for empty StateCard icon and action slots', async () => {
    const { root: emptyStateCard } = await render(<gt-state-card title="Loading" />);
    const { root: populatedStateCard } = await render(
      <gt-state-card title="Loading">
        <span slot="icon">I</span>
        <button slot="actions">Retry</button>
      </gt-state-card>
    );

    expect(emptyStateCard.shadowRoot?.querySelector('[part="icon"]')?.hasAttribute('hidden')).toBe(
      true
    );
    expect(
      emptyStateCard.shadowRoot?.querySelector('[part="actions"]')?.hasAttribute('hidden')
    ).toBe(true);
    expect(
      populatedStateCard.shadowRoot?.querySelector('[part="icon"]')?.hasAttribute('hidden')
    ).toBe(false);
    expect(
      populatedStateCard.shadowRoot?.querySelector('[part="actions"]')?.hasAttribute('hidden')
    ).toBe(false);
  });

  it('exposes the desktop state-card surface and typography override contract', async () => {
    const { root } = await render(
      <gt-state-card title="Load failed" description="Try again" state="error" />
    );
    const css = readFileSync(new URL('./gt-state-card/gt-state-card.css', import.meta.url), 'utf8');
    const contract = readFileSync(
      new URL('./gt-state-card/gt-state-card.contract.ts', import.meta.url),
      'utf8'
    );

    for (const variable of [
      '--gt-state-card-min-width',
      '--gt-state-card-gap',
      '--gt-state-card-padding',
      '--gt-state-card-radius',
      '--gt-state-card-shadow',
      '--gt-state-card-title-color',
      '--gt-state-card-description-color',
      '--gt-state-card-eyebrow-color',
      '--gt-state-card-description-max-width',
      '--gt-state-card-actions-gap',
    ]) {
      expect(contract).toContain(`'${variable}'`);
    }

    expect(root.shadowRoot?.querySelector('[part="title"]')?.textContent).toBe('Load failed');
    expect(root.shadowRoot?.querySelector('[part="description"]')?.textContent).toBe('Try again');
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ 'box-sizing': 'border-box' })
    );
    expect(cssDeclarations(css)).toContainEqual(expect.objectContaining({ width: '100%' }));
    expect(cssDeclarations(css)).toContainEqual(expect.objectContaining({ 'min-width': '0' }));
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ 'font-family': 'var(--ui-font-family, var(--gt-font-family))' })
    );
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ padding: 'var(--gt-state-card-padding, 0)' })
    );
    expect(cssDeclarations(css)).toContainEqual(
      expect.objectContaining({ gap: 'var(--gt-state-card-actions-gap, 12px)' })
    );
  });
});
