import { clamp } from '../../utils/motion';
import { Component, Event, Prop, h, type EventEmitter } from '@stencil/core';

@Component({ tag: 'gt-compare-slider', shadow: true, styleUrl: 'gt-compare-slider.css' })
export class GtCompareSlider {
  @Prop({ mutable: true }) value = 50;
  @Prop() label = '对比位置';
  @Event({ eventName: 'gt-change' }) change!: EventEmitter<{ value: number }>;
  private input = (e: Event) => {
    this.value = (e.target as HTMLInputElement).valueAsNumber;
    this.change.emit({ value: this.value });
  };
  render() {
    const v = clamp(this.value);
    return (
      <div part="frame" style={{ '--split': `${v}%` }}>
        <div part="after">
          <slot name="after" />
        </div>
        <div part="before">
          <slot name="before" />
        </div>
        <i part="divider" aria-hidden="true" />
        <input
          part="range"
          type="range"
          min="0"
          max="100"
          value={v}
          aria-label={this.label}
          onInput={this.input}
        />
      </div>
    );
  }
}
