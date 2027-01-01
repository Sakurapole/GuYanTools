import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { compile } from 'sass-embedded';
import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import TaskSwitcher from './TaskSwitcher.vue';
import { readTaskSwitcherMode, writeTaskSwitcherMode } from './task_switcher_mode';

describe('task switcher stage manager hit targets', () => {
  const sheet = document.createElement('style');
  sheet.textContent = compile(resolve(__dirname, 'task_switcher.scss')).css;
  document.head.append(sheet);
  const rules = Array.from(sheet.sheet!.cssRules).filter(
    (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule
  );
  sheet.remove();

  function declarations(selector: string) {
    const matching = rules.filter((rule) => rule.selectorText.split(/,\s*/).includes(selector));
    expect(matching.length).toBeGreaterThan(0);
    return matching.map((rule) => rule.style);
  }

  it('projects each list from the original vanishing point without sharing hit-test depth', () => {
    const [rail] = declarations('.task-switcher__rail');
    expect(rail.getPropertyValue('--task-rail-tilt')).toBe('-24deg');
    expect(rail.getPropertyValue('--task-rail-perspective')).toBe('900px');
    for (const selector of ['rail-toolbar', 'rail-list::part(content)', 'rail-page']) {
      for (const style of declarations(`.task-switcher__${selector}`)) {
        expect(style.getPropertyValue('transform-style')).not.toBe('preserve-3d');
      }
    }
    for (const selector of ['rail-toolbar', 'rail-page']) {
      const styles = declarations(`.task-switcher__${selector}`);
      expect(styles.map((style) => style.perspective)).toContain('var(--task-rail-perspective)');
      expect(styles.map((style) => style.getPropertyValue('perspective-origin'))).toContain(
        '50% 110px'
      );
    }
    const page = declarations('.task-switcher__rail-page');
    const origin = page.find((style) => style.getPropertyValue('--task-origin-y'));
    expect(origin?.getPropertyValue('--task-origin-y')).toContain('--task-rail-scroll-top');
    expect(origin?.getPropertyValue('perspective-origin')).toContain('--task-origin-y');
  });

  it('tilts each item in its parent projection and faces it forward on hover', () => {
    for (const selector of [
      '.task-switcher__rail-mode-button',
      '.task-switcher__rail-entry-button',
      '.task-switcher__rail-entry',
      '.task-switcher__rail .task-switcher__card',
    ]) {
      const item = declarations(selector).find((style) => style.transform);
      expect(item?.transform).toContain('rotateY(var(--task-rail-tilt))');
      expect(item?.transform).not.toContain('perspective(');
      expect(item?.getPropertyValue('transform-origin')).toBe('center top');
    }
  });

  it('centers the open item and moves the neighbouring rows away from its edges', () => {
    const page = '.task-switcher__rail-page';
    for (const selector of [
      '.task-switcher__rail-mode-button:hover',
      '.task-switcher__rail-entry-button:hover',
      `${page} > :hover`,
      `${page}:not(:has(> :hover)) > :focus-within`,
    ]) {
      const face = declarations(selector).find((style) => style.transform);
      expect(face?.getPropertyValue('--task-rail-tilt')).toBe('0deg');
      expect(face?.transform).toContain('translate3d(0, 0, 0)');
      expect(face?.transform).not.toMatch(/hit-inset|pointer|clearance/);
    }
    const before = declarations(`${page} > :has(~ :hover)`)[0];
    const after = declarations(`${page} > :hover ~ *`)[0];
    expect(before.getPropertyValue('--task-clearance-y')).toMatch(/^min\(\s*0px,/);
    expect(after.getPropertyValue('--task-clearance-y')).toMatch(/^max\(\s*0px,/);
    for (const style of [before, after]) {
      expect(style.getPropertyValue('--task-clearance-y')).toContain('var(--task-row-y)');
    }
  });

  it('uses the pointer position only for the hit area when re-entering a scrolled row', async () => {
    const previous = readTaskSwitcherMode();
    writeTaskSwitcherMode('stage-manager');
    const wrapper = mount(TaskSwitcher, {
      props: { overlayControlled: true, hostOverlay: true, overlayOpen: true, hideTrigger: true },
      global: {
        plugins: [createPinia()],
        stubs: {
          IconRenderer: true,
          UiPersonalizationConfig: true,
          UiScrollbar: {
            template: '<div><slot /></div>',
            data: () => ({ viewportRef: { scrollTop: 360 } }),
          },
        },
      },
    });
    try {
      await wrapper.get('.task-switcher__rail-list').trigger('scroll');
      const rail = wrapper.get<HTMLElement>('.task-switcher__rail').element;
      expect(rail.style.getPropertyValue('--task-rail-scroll-top')).toBe('360px');

      for (const selector of ['.task-switcher__card', '.task-switcher__rail-entry:nth-child(3)']) {
        const item = wrapper.get<HTMLElement>(selector).element;
        const page = item.parentElement!;
        page.getBoundingClientRect = () => new DOMRect(920, -268, 316, 800);
        Object.defineProperties(item, {
          offsetParent: { value: page },
          offsetTop: { value: 540 },
          clientLeft: { value: 1 },
          clientTop: { value: 1 },
          clientWidth: { value: 314 },
          clientHeight: { value: 38 },
        });
        expect(item.style.getPropertyValue('--task-index')).toBe(
          selector === '.task-switcher__card' ? '0' : '2'
        );
        const hitAreas = new Set<string>();
        for (const [clientX, clientY, offsetX] of [
          [1209, 309, 285],
          [952, 256, 14],
        ]) {
          const enter = new MouseEvent('pointerenter', { clientX, clientY });
          Object.defineProperties(enter, { offsetX: { value: offsetX }, offsetY: { value: 16 } });
          item.dispatchEvent(enter);
          expect(item.style.transform).toBe('');
          hitAreas.add(item.style.getPropertyValue('--task-hit-inset'));
        }
        expect(hitAreas.size).toBe(2);
        await wrapper.get('.task-switcher__rail-entry-button').trigger('click');
      }
    } finally {
      wrapper.unmount();
      writeTaskSwitcherMode(previous);
    }
  });
});
