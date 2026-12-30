import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const componentPaths = [
  resolve(process.cwd(), 'src/windows/main/widgets/home/renderers/TerminalProfileGroupWidget.vue'),
  resolve(process.cwd(), 'src/windows/main/widgets/home/renderers/FtpProfileGroupWidget.vue'),
];

describe('home grouped connection widget tab scrolling', () => {
  it('uses the library scrollable tabs for SSH groups', () => {
    const source = readFileSync(componentPaths[0], 'utf8');
    expect(source).toMatch(/<gt-tabs[\s\S]*?variant="scrollable"[\s\S]*?aria-label="SSH 分组"/);
    expect(source).toContain('@gt-change="activeFolderId = $event.detail.value"');
  });

  it('provides accessible controls for overflowing FTP tabs', () => {
    const source = readFileSync(componentPaths[1], 'utf8');

    expect(source).toContain('canScrollLeft');
    expect(source).toContain('canScrollRight');
    expect(source).toContain('scrollTabs');
    expect(source).toContain('ResizeObserver');
    expect(source).toContain('iconify:lucide:chevron-left');
    expect(source).toContain('iconify:lucide:chevron-right');
    expect(source).toContain('aria-label="向左滚动分组"');
    expect(source).toContain('aria-label="向右滚动分组"');
    expect(source).toContain('scrollBy({');
    expect(source).toContain('direction * Math.max');
  });

  it.each(componentPaths)('keeps the tab rail full width beside the card title in %s', (path) => {
    const source = readFileSync(path, 'utf8');
    const widgetPrefix = path.includes('Ftp') ? 'ftp' : 'terminal';
    const headerMain = source.indexOf(`class="${widgetPrefix}-group-widget__header-main"`);
    const titleRow = source.indexOf(`class="${widgetPrefix}-group-widget__title-row"`);
    const count = source.indexOf(`class="${widgetPrefix}-group-widget__count"`);
    const stripClass = widgetPrefix === 'ftp' ? 'tab-strip' : 'tabs';
    const tabStrip = source.indexOf(`class="${widgetPrefix}-group-widget__${stripClass}"`);

    expect(headerMain).toBeGreaterThan(-1);
    expect(titleRow).toBeGreaterThan(headerMain);
    expect(count).toBeGreaterThan(titleRow);
    expect(tabStrip).toBeGreaterThan(headerMain);
    expect(source).toContain(`.${widgetPrefix}-group-widget__title-row`);
    expect(source).toContain(`.${widgetPrefix}-group-widget__${stripClass}`);
  });
});
