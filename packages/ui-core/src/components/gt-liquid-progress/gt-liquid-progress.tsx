import { Component, Element, Prop, h } from '@stencil/core';
import { clamp, observeMotion } from '../../utils/motion';

@Component({ tag: 'gt-liquid-progress', shadow: true, styleUrl: 'gt-liquid-progress.css' })
export class GtLiquidProgress {
  @Element() element!: HTMLElement;
  private stop?: () => void;
  connectedCallback() {
    this.stop = observeMotion(this.element);
  }
  disconnectedCallback() {
    this.stop?.();
  }

  @Prop() value = 0;
  @Prop() label = '容量';
  render() {
    const v = clamp(this.value);
    return (
      <div part="vessel" role="progressbar" aria-label={this.label} aria-valuenow={v}>
        <div part="water" style={{ transform: `translateY(${100 - v}%)` }}>
          {v > 0 && v < 100 && (
            <svg viewBox="0 0 200 10" preserveAspectRatio="none">
              <path d="M0 5 Q25 -3 50 5 T100 5 T150 5 T200 5 V10 H0Z" />
            </svg>
          )}
        </div>
        <b part="label">{Math.floor(v)}%</b>
      </div>
    );
  }
}
