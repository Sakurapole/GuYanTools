import { Component, Element, h } from '@stencil/core';
import { reduced } from '../../utils/motion';

@Component({ tag: 'gt-spotlight', shadow: true, styleUrl: 'gt-spotlight.css' })
export class GtSpotlight {
  @Element() element!: HTMLElement;
  private point = (e: PointerEvent) => {
    if (reduced(this.element)) return;
    const box = this.element.getBoundingClientRect();
    this.element.style.setProperty('--spot-x', `${e.clientX - box.left}px`);
    this.element.style.setProperty('--spot-y', `${e.clientY - box.top}px`);
  };
  private reset = () => {
    this.element.style.removeProperty('--spot-x');
    this.element.style.removeProperty('--spot-y');
  };
  render() {
    return (
      <div part="surface" onPointerMove={this.point} onPointerLeave={this.reset}>
        <slot />
      </div>
    );
  }
}
