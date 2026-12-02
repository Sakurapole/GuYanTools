import { Component, Element, h, Host, Prop, State } from '@stencil/core';
@Component({ tag: 'gt-setting-row', shadow: true, styleUrl: 'gt-setting-row.css' })
export class GtSettingRow {
  @Element() host!: HTMLElement;
  @State() private slots: Record<string, boolean> = {};
  componentDidLoad(): void {
    this.syncSlots();
  }
  private syncSlots = (): void => {
    const nodes = Array.from(this.host.childNodes);
    this.slots = Object.fromEntries(
      ['hint', 'value', 'control'].map((name) => [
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

  @Prop() label = '';
  @Prop() hint = '';
  @Prop() value: string | number = '';
  @Prop({ reflect: true }) bordered = true;
  render() {
    return (
      <Host>
        <div
          part="base"
          class={`ui-setting-row ${this.bordered ? 'ui-setting-row--bordered' : ''}`}
        >
          <div part="main" class="ui-setting-row__main">
            <span part="label" class="ui-setting-row__label">
              <slot onSlotchange={this.syncSlots} name="label">
                {this.label}
              </slot>
            </span>
            <small part="hint" hidden={!this.slots.hint && !this.hint} class="ui-setting-row__hint">
              <slot onSlotchange={this.syncSlots} name="hint">
                {this.hint}
              </slot>
            </small>
          </div>
          <strong
            part="value"
            hidden={!this.slots.value && !(this.value !== '')}
            class="ui-setting-row__value"
          >
            <slot onSlotchange={this.syncSlots} name="value">
              {this.value}
            </slot>
          </strong>
          <div part="control" hidden={!this.slots.control} class="ui-setting-row__control">
            <slot onSlotchange={this.syncSlots} />
          </div>
        </div>
      </Host>
    );
  }
}
