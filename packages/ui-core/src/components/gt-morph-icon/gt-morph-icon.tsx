import { Component, Prop, h } from '@stencil/core';

const paths = {
  play: ['M6 4 L19 12 L6 20', 'M6 4 L6 12 L6 20'],
  pause: ['M16 5 L16 12 L16 19', 'M8 5 L8 12 L8 19'],
  check: ['M4 12 L10 18 L20 6', 'M4 12 L7 15 L10 18'],
  close: ['M5 5 L12 12 L19 19', 'M5 19 L12 12 L19 5'],
  plus: ['M12 4 L12 12 L12 20', 'M4 12 L12 12 L20 12'],
};
@Component({ tag: 'gt-morph-icon', shadow: true, styleUrl: 'gt-morph-icon.css' })
export class GtMorphIcon {
  @Prop() shape: 'play' | 'pause' | 'check' | 'close' | 'plus' = 'play';
  @Prop() label = '';
  render() {
    return (
      <svg
        part="icon"
        viewBox="0 0 24 24"
        role={this.label ? 'img' : undefined}
        aria-label={this.label || undefined}
        aria-hidden={this.label ? undefined : 'true'}
      >
        {(Object.hasOwn(paths, this.shape) ? paths[this.shape] : paths.play).map((d) => (
          <path part="stroke" d={d} style={{ d: `path("${d}")` }} />
        ))}
      </svg>
    );
  }
}
