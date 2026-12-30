import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { cssDeclarations, cssSelectors } from './css-test-helpers';

const sourceRoot = join(process.cwd(), 'src');

describe('Stencil style contract', () => {
  it('compares declarations within their selector while ignoring CSS formatting', () => {
    const css =
      ":host([size='sm']) { height: 28px; width:\n var( --size, 28px ); } button { height: 40px; }";

    expect(cssDeclarations(css, ':host([size="sm"])')).toEqual([
      { height: '28px', width: 'var(--size, 28px)' },
    ]);
    expect(cssDeclarations(css, 'button')).toEqual([{ height: '40px' }]);
    expect(cssDeclarations(css, ':host([size="lg"])')).toEqual([]);
  });

  it('loads tokens through the Stencil global stylesheet', () => {
    expect(readFileSync(join(sourceRoot, 'global/gt-tokens.css'), 'utf8')).toMatch(
      /@import\s+(['"])\.\.\/styles\/tokens\.css\1\s*;/
    );
  });

  it('keeps the published token entry as a stylesheet-only re-export', () => {
    expect(readFileSync(join(sourceRoot, 'tokens.css'), 'utf8').trim()).toMatch(
      /^@import\s+(['"])\.\/styles\/tokens\.css\1\s*;$/
    );
  });

  it('publishes the global overlay layer separately from tokens', () => {
    expect(readFileSync(join(sourceRoot, 'overlay.css'), 'utf8').trim()).toMatch(
      /^@import\s+(['"])\.\/styles\/overlay-layer\.css\1\s*;$/
    );
  });

  it('bridges dialog overlays to the desktop dialog visual tokens', () => {
    const overlay = readFileSync(join(sourceRoot, 'styles/overlay-layer.css'), 'utf8');

    expect(overlay).toContain('--ui-dialog-overlay');
    expect(overlay).toContain('--ui-surface-dialog');
    expect(overlay).toContain('--ui-card-shadow');
    expect(overlay).toContain('align-items: center;');
  });

  it('restores pointer input for modal dialogs inside transparent Remote UI overlay hosts', () => {
    const overlay = readFileSync(join(sourceRoot, 'styles/overlay-layer.css'), 'utf8');

    expect(cssDeclarations(overlay, '[data-gt-overlay="dialog"]')).toContainEqual(
      expect.objectContaining({ 'pointer-events': 'auto' })
    );
  });

  it('uses 8px corners for popup dialog panels', () => {
    const overlay = readFileSync(join(sourceRoot, 'styles/overlay-layer.css'), 'utf8');
    expect(
      cssDeclarations(overlay, '[data-gt-overlay="popup"][data-variant="dialog"] [part="panel"]')
    ).toContainEqual(expect.objectContaining({ 'border-radius': '8px' }));
  });
  it('animates dialog entrance and disables motion when requested', () => {
    const overlay = readFileSync(join(sourceRoot, 'styles/overlay-layer.css'), 'utf8');

    expect(overlay).toContain('animation: gt-dialog-mask-in');
    expect(overlay).toContain('animation: gt-dialog-panel-in');
    expect(cssSelectors(overlay)).toContain(
      '[data-gt-overlay="popup"][data-variant="dialog"] [part="panel"]'
    );
    expect(overlay).toContain('@container style(--gt-motion-preference: reduce)');
  });

  it('keeps body-level date and time picker portals styled in the shared layer', () => {
    const overlay = readFileSync(join(sourceRoot, 'styles/overlay-layer.css'), 'utf8');

    expect(cssSelectors(overlay)).toContain('[data-gt-overlay="date-picker"] [part="calendar"]');
    expect(cssSelectors(overlay)).toContain(
      '[data-gt-overlay="date-picker"] [part="day"][data-selected]'
    );
    expect(cssSelectors(overlay)).toContain('[data-gt-overlay="time-picker"] [part="columns"]');
    expect(cssSelectors(overlay)).toContain(
      '[data-gt-overlay="time-picker"] [part="item"][data-selected]'
    );
  });

  it('keeps dialog portals on the application font and input text vertically centered', () => {
    const overlayController = readFileSync(join(sourceRoot, 'utils/overlay-controller.ts'), 'utf8');
    const inputCss = readFileSync(join(sourceRoot, 'components/gt-input/gt-input.css'), 'utf8');

    expect(overlayController).toContain('this.element.style.fontFamily = styles.fontFamily;');
    expect(overlayController).toContain("name.startsWith('--ui-')");
    expect(cssDeclarations(inputCss, 'input')).toContainEqual(
      expect.objectContaining({
        height: 'auto',
        'min-height': '0',
        'align-self': 'center',
        'line-height': '1.4',
      })
    );
  });

  it('keeps menu item icons, labels, and suffixes on one vertical center line', () => {
    const menuItemCss = readFileSync(
      join(sourceRoot, 'components/gt-menu-item/gt-menu-item.css'),
      'utf8'
    );

    expect(menuItemCss).toContain('line-height: 18px;');
    expect(cssSelectors(menuItemCss)).toContain('[part="label"]');
    expect(menuItemCss).toContain('display: inline-flex;');
    expect(menuItemCss).toContain('align-items: center;');
    expect(cssSelectors(menuItemCss)).toContain('[part="icon"]');
    expect(menuItemCss).toContain('line-height: 0;');
  });

  it('keeps fixed styles out of component behavior files', () => {
    const source = readFileSync(join(sourceRoot, 'components/gt-button/gt-button.tsx'), 'utf8');

    expect(source).not.toMatch(/<style|innerHTML|:host\s*\{|background\s*:/);
    expect(source).toContain("styleUrl: 'gt-button.css'");
  });
});
