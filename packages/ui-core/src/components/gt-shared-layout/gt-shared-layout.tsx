import { Component, Element, Method, h } from '@stencil/core';
import { LayoutMotion } from '../../utils/motion';

@Component({ tag: 'gt-shared-layout', shadow: true, styleUrl: 'gt-shared-layout.css' })
export class GtSharedLayout {
  @Element() element!: HTMLElement;
  private layout = new LayoutMotion();
  private targets() {
    return Array.from(this.element.querySelectorAll<HTMLElement>('[data-key]')).filter(
      (el) => el.closest('gt-shared-layout') === this.element
    );
  }
  @Method() async capture() {
    this.layout.capture(this.targets());
  }
  @Method() async play() {
    this.layout.play(this.element, this.targets());
  }
  disconnectedCallback() {
    this.layout.destroy();
  }
  render() {
    return (
      <div part="stage">
        <slot />
      </div>
    );
  }
}
