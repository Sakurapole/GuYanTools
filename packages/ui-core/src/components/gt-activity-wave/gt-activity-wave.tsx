import { Component, Prop, h } from '@stencil/core';
import { clamp } from '../../utils/motion';

@Component({ tag: 'gt-activity-wave', shadow: true, styleUrl: 'gt-activity-wave.css' })
export class GtActivityWave {
  @Prop() samples: number[] = [];
  @Prop() label = '活动强度';
  render() {
    const points = this.samples.slice(-128);
    return (
      <div
        part="wave"
        role="img"
        aria-label={`${this.label} · ${Math.round(clamp(points[points.length - 1], 1) * 100)}%`}
      >
        {points.map((v) => (
          <i part="bar" style={{ transform: `scaleY(${Math.max(0.04, clamp(v, 1))})` }} />
        ))}
      </div>
    );
  }
}
