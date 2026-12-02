import { Component, Element, h, Host, Prop, State } from '@stencil/core';
@Component({ tag: 'gt-panel-header', shadow: true, styleUrl: 'gt-panel-header.css' })
export class GtPanelHeader {
  @Element() host!: HTMLElement;
  @State() private slots: Record<string, boolean> = {};
  componentDidLoad(): void {
    this.syncSlots();
  }
  private syncSlots = (): void => {
    const nodes = Array.from(this.host.childNodes);
    this.slots = Object.fromEntries(
      ['actions'].map((name) => [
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

  @Prop() heading = '';
  @Prop() subtitle = '';
  render() {
    return (
      <Host>
        <header part="base" class="ui-panel-header">
          <div part="text" class="ui-panel-header__text">
            <h3 part="title">{this.heading}</h3>
            {this.subtitle ? <p part="subtitle">{this.subtitle}</p> : null}
          </div>
          <div part="actions" hidden={!this.slots.actions} class="ui-panel-header__actions">
            <slot onSlotchange={this.syncSlots} name="actions" />
          </div>
        </header>
      </Host>
    );
  }
}
