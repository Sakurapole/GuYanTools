import { Component, Element, Prop, h } from '@stencil/core';
import { clamp, observeMotion } from '../../utils/motion';

@Component({ tag: 'gt-skeleton-morph', shadow: true, styleUrl: 'gt-skeleton-morph.css' })
export class GtSkeletonMorph {
  @Element() element!: HTMLElement;
  private stop?: () => void;
  connectedCallback() {
    this.stop = observeMotion(this.element);
  }
  disconnectedCallback() {
    this.stop?.();
  }

  @Prop({ reflect: true }) loading = false;
  @Prop() lines = 3;
  render() {
    return (
      <div part="base" aria-busy={String(this.loading)}>
        <div part="content" inert={this.loading} aria-hidden={String(this.loading)}>
          <slot />
        </div>
        <div part="placeholder" aria-hidden="true">
          {Array.from({ length: Math.max(1, clamp(this.lines, 12)) }, () => (
            <i />
          ))}
        </div>
      </div>
    );
  }
}
