import { Component, Element, Prop, State, Watch, h } from '@stencil/core';
import { clamp, duration, reduced } from '../../utils/motion';

@Component({ tag: 'gt-animated-number', shadow: true, styleUrl: 'gt-animated-number.css' })
export class GtAnimatedNumber {
  @Element() element!: HTMLElement;
  @Prop() value = 0;
  @Prop() precision = 0;
  @Prop() suffix = '';
  @State() private current = 0;
  private frame?: number;
  connectedCallback() {
    this.current = this.value;
  }
  disconnectedCallback() {
    this.cancelFrame();
  }
  private cancelFrame() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }
  @Watch('value') change(next: number) {
    this.cancelFrame();
    const from = this.current,
      start = performance.now(),
      ms = duration(this.element);
    if (
      !this.element.isConnected ||
      reduced(this.element) ||
      !ms ||
      !Number.isFinite(from + next)
    ) {
      this.current = next;
      return;
    }
    const step = (now: number) => {
      const p = clamp((now - start) / ms, 1);
      this.current = from + (next - from) * (1 - (1 - p) ** 3);
      if (p < 1) this.frame = requestAnimationFrame(step);
      else {
        this.current = next;
        this.frame = undefined;
      }
    };
    this.frame = requestAnimationFrame(step);
  }
  render() {
    const format = (n: number) => n.toFixed(clamp(Math.floor(this.precision), 10)) + this.suffix;
    return (
      <span part="value">
        <span aria-hidden="true">{format(this.current)}</span>
        <span class="sr">{format(this.value)}</span>
      </span>
    );
  }
}
