import { Component, Prop, h } from '@stencil/core';

@Component({ tag: 'gt-animated-timeline', shadow: true, styleUrl: 'gt-animated-timeline.css' })
export class GtAnimatedTimeline {
  @Prop() steps: string[] = [];
  @Prop() current = 0;
  @Prop() failed = false;
  render() {
    return (
      <ol part="track">
        {this.steps.map((label, i) => (
          <li
            part="step"
            aria-current={i === this.current ? 'step' : undefined}
            class={{ done: i < this.current, failed: this.failed && i === this.current }}
          >
            <b part="marker">
              {i < this.current ? '✓' : this.failed && i === this.current ? '!' : i + 1}
            </b>
            {label}
          </li>
        ))}
      </ol>
    );
  }
}
