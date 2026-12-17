import { Component, Element, Method, Prop, State, h } from '@stencil/core';
import { clamp, reduced } from '../../utils/motion';

@Component({ tag: 'gt-completion-burst', shadow: true, styleUrl: 'gt-completion-burst.css' })
export class GtCompletionBurst {
  @Element() element!: HTMLElement;
  @State() private cycle = 0;
  @Prop() count = 16;
  @Prop() label = '已完成';
  @Method() async celebrate() {
    if (this.element.isConnected) this.cycle++;
  }
  disconnectedCallback() {
    this.cycle = 0;
  }
  render() {
    const n = clamp(Math.floor(this.count), 48);
    return (
      <span part="base">
        <slot />
        <span part="message" role="status" key={this.cycle}>
          {this.cycle ? this.label : ''}
        </span>
        {this.cycle > 0 &&
          !reduced(this.element) &&
          Array.from({ length: n }, (_, i) => (
            <i
              key={`${this.cycle}-${i}`}
              part="spark"
              aria-hidden="true"
              style={{ '--angle': `${(360 * i) / n}deg`, '--radius': `${32 + (i % 4) * 8}px` }}
            />
          ))}
      </span>
    );
  }
}
