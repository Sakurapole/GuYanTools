import { describe, it, expect, vi } from 'vitest';
import { h, render } from '@stencil/vitest';
import './gt-action-confirm/gt-action-confirm';
import './gt-progress-ring/gt-progress-ring';
import './gt-activity-wave/gt-activity-wave';
import './gt-command-palette/gt-command-palette';
import './gt-reorder-list/gt-reorder-list';
import './gt-toast-stack/gt-toast-stack';
import './gt-checkbox/gt-checkbox';
import './gt-compare-slider/gt-compare-slider';
import './gt-expandable-card/gt-expandable-card';
import './gt-status-beacon/gt-status-beacon';
import './gt-completion-burst/gt-completion-burst';
import './gt-morph-icon/gt-morph-icon';
import './gt-liquid-progress/gt-liquid-progress';
import './gt-animated-timeline/gt-animated-timeline';
import { LayoutMotion } from '../utils/motion';
const tools = [
  { id: 'a', label: '终端' },
  { id: 'b', label: '传输', keywords: 'ftp' },
];
describe('motion interactions', () => {
  it('draws a normalized check path but leaves the indeterminate bar solid', async () => {
    const { root, waitForChanges } = await render(<gt-checkbox checked />);
    const length = () => root.shadowRoot!.querySelector('path')!.getAttribute('pathLength');
    expect(length()).toBe('1');
    (root as HTMLGtCheckboxElement).indeterminate = true;
    await waitForChanges();
    expect(length()).toBeNull();
  });
  it('keeps a minimum hold time and exposes disabled state', async () => {
    const { root } = await render(<gt-action-confirm holdMs={12} disabled />);
    const button = root.shadowRoot!.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toContain('300');
    expect(button.hasAttribute('disabled')).toBe(true);
  });
  it('has no active descendant when commands are empty', async () => {
    const { root } = await render(<gt-command-palette items={[]} />);
    expect(root.shadowRoot!.querySelector('input')!.hasAttribute('aria-activedescendant')).toBe(
      false
    );
    expect(root.shadowRoot!.querySelector('[role=status]')!.textContent).toContain('没有匹配');
  });
  it('disables reorder at both edges', async () => {
    const { root } = await render(<gt-reorder-list items={tools} />);
    const buttons = root.shadowRoot!.querySelectorAll('button');
    expect(buttons[1].hasAttribute('disabled')).toBe(true);
    expect(buttons[5].hasAttribute('disabled')).toBe(true);
    expect(buttons[2].hasAttribute('disabled')).toBe(false);
  });
  it('hides notifications below the third collapsed layer', async () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ id: String(i), message: 'test' }));
    const { root, waitForChanges } = await render(<gt-toast-stack items={items} />);
    expect(root.shadowRoot!.querySelectorAll('article[hidden]')).toHaveLength(2);
    (root as HTMLGtToastStackElement).expanded = true;
    await waitForChanges();
    expect(root.shadowRoot!.querySelectorAll('article[hidden]')).toHaveLength(0);
  });
  it('clamps percentages, preserving failure text at 100%', async () => {
    const { root } = await render(<gt-progress-ring value={120} failed />);
    const el = root.shadowRoot!.querySelector('div')!;
    expect(el.getAttribute('aria-valuenow')).toBe('100');
    expect(el.getAttribute('aria-valuetext')).toBe('失败');
  });
  it('stops liquid waves at both ends', async () => {
    const { root, waitForChanges } = await render(<gt-liquid-progress value={-4} />);
    const wave = () => root.shadowRoot!.querySelector('svg');
    expect(wave()).toBeNull();
    for (const value of [50, 100]) {
      (root as HTMLGtLiquidProgressElement).value = value;
      await waitForChanges();
      expect(!!wave()).toBe(value === 50);
    }
  });
  it('limits sample nodes and normalizes peaks', async () => {
    const { root } = await render(<gt-activity-wave samples={Array(160).fill(3)} />);
    expect(root.shadowRoot!.querySelectorAll('i')).toHaveLength(128);
    expect(root.shadowRoot!.querySelector('div')!.getAttribute('aria-label')).toContain('100%');
  });
  it('exposes position through a native range', async () => {
    const { root } = await render(<gt-compare-slider value={-1} />);
    expect(root.shadowRoot!.querySelector('input')!.value).toBe('0');
  });
  it('synchronizes expansion and accessible state', async () => {
    const { root, waitForChanges } = await render(<gt-expandable-card />);
    const button = root.shadowRoot!.querySelector('button')!;
    button.click();
    await waitForChanges();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(root.shadowRoot!.querySelector('[part=body]')!.getAttribute('aria-hidden')).toBe(
      'false'
    );
  });
  it('uses explicit labels for connection states', async () => {
    const { root } = await render(<gt-status-beacon status="error" />);
    expect(root.shadowRoot!.querySelector('[role=status]')!.textContent).toContain('连接失败');
  });
  it('exposes the current workflow step', async () => {
    const { root } = await render(
      <gt-animated-timeline steps={['检查', '同步']} current={1} failed />
    );
    expect(root.shadowRoot!.querySelector('[aria-current=step]')!.textContent).toContain('!同步');
  });
  it('preserves path count while morphing', async () => {
    const { root, waitForChanges } = await render(<gt-morph-icon shape="play" />);
    const paths = root.shadowRoot!.querySelectorAll('path');
    expect(paths).toHaveLength(2);
    (root as HTMLGtMorphIconElement).shape = 'pause';
    await waitForChanges();
    expect(paths[0].getAttribute('d')).toContain('16 5');
  });
  it('announces completion without particles for reduced motion', async () => {
    const { root, waitForChanges } = await render(
      <gt-completion-burst data-reduced-motion="true" />
    );
    await (root as HTMLGtCompletionBurstElement).celebrate();
    await waitForChanges();
    expect(root.shadowRoot!.querySelector('i')).toBeNull();
    expect(root.shadowRoot!.querySelector('[role=status]')!.textContent).toBe('已完成');
  });
  it('cancels in-flight layout animations when recapturing or destroying', () => {
    const host = document.createElement('div');
    const row = document.createElement('div');
    row.dataset.key = 'a';
    let left = 0;
    const cancel = vi.fn();
    Object.assign(row, {
      getBoundingClientRect: () => ({ width: 40, height: 10, left, top: 0 }),
      animate: () => ({ cancel }),
    });
    const motion = new LayoutMotion();
    motion.capture([row]);
    left = 10;
    motion.play(host, [row]);
    motion.capture([row]);
    expect(cancel).toHaveBeenCalledOnce();
    left = 15;
    motion.play(host, [row]);
    motion.destroy();
    motion.destroy();
    expect(cancel).toHaveBeenCalledTimes(2);
  });
});
