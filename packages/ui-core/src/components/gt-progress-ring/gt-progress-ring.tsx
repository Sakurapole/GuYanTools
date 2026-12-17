import { Component, Prop, h } from '@stencil/core';
import { clamp } from '../../utils/motion';

@Component({ tag: 'gt-progress-ring', shadow: true, styleUrl: 'gt-progress-ring.css' })
export class GtProgressRing {
  @Prop() value = 0;
  @Prop() label = '任务进度';
  @Prop() failed = false;
  render() {
    const v = clamp(this.value);
    const text = this.failed ? '失败' : v === 100 ? '完成' : `${Math.floor(v)}%`;
    return (
      <div
        part="base"
        role="progressbar"
        aria-label={this.label}
        aria-valuenow={v}
        aria-valuetext={text}
        class={{ failed: this.failed }}
      >
        <svg viewBox="0 0 80 80" aria-hidden="true">
          <circle cx="40" cy="40" r="35" />
          <circle
            part="arc"
            cx="40"
            cy="40"
            r="35"
            pathLength="100"
            stroke-dasharray="100"
            stroke-dashoffset={100 - v}
          />
        </svg>
        <b part="label" key={this.failed ? 'fail' : v === 100 ? 'ok' : 'run'}>
          {text}
        </b>
      </div>
    );
  }
}
