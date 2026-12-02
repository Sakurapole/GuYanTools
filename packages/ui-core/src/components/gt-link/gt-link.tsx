import { Component, h, Host, Prop } from '@stencil/core';
@Component({ tag: 'gt-link', shadow: true, styleUrl: 'gt-link.css' })
export class GtLink {
  @Prop() href = '';
  @Prop() target = '';
  @Prop() rel = '';
  render() {
    return (
      <Host>
        <a
          part="base"
          class="ui-link"
          href={this.href || undefined}
          target={this.target || undefined}
          rel={this.rel || undefined}
        >
          <slot />
        </a>
      </Host>
    );
  }
}
