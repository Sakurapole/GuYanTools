import { Component, Element, h, Host, Prop, State } from '@stencil/core';
@Component({ tag: 'gt-toolbar', shadow: true, styleUrl: 'gt-toolbar.css' })
export class GtToolbar {
  @Element() host!: HTMLElement;
  @State() private slots: Record<string, boolean> = {};
  componentDidLoad(): void {
    this.syncSlots();
  }
  private syncSlots = (): void => {
    const nodes = Array.from(this.host.childNodes);
    this.slots = Object.fromEntries(
      ['leading', 'trailing'].map((name) => [
        name,
        nodes.some(
          (node) =>
            (node.nodeType === 1
              ? (node as HTMLElement).getAttribute('slot') || 'control'
              : node.textContent?.trim()
                ? 'control'
                : '') === name
        ),
      ])
    );
  };

  @Prop({ reflect: true }) density: 'compact' | 'normal' = 'normal';
  @Prop({ reflect: true }) wrap = false;
  @Prop({ reflect: true }) align: 'start' | 'center' | 'end' | 'between' = 'start';
  render() {
    return (
      <Host>
        <div
          part="base"
          class={`ui-toolbar ui-toolbar--${this.density} ui-toolbar--${this.align} ${this.wrap ? 'ui-toolbar--wrap' : ''}`}
        >
          <div
            part="leading"
            hidden={!this.slots.leading}
            class="ui-toolbar__group ui-toolbar__group--leading"
          >
            <slot onSlotchange={this.syncSlots} name="leading" />
          </div>
          <div part="main" class="ui-toolbar__group ui-toolbar__group--main">
            <slot onSlotchange={this.syncSlots} />
          </div>
          <div
            part="trailing"
            hidden={!this.slots.trailing}
            class="ui-toolbar__group ui-toolbar__group--trailing"
          >
            <slot onSlotchange={this.syncSlots} name="trailing" />
          </div>
        </div>
      </Host>
    );
  }
}
