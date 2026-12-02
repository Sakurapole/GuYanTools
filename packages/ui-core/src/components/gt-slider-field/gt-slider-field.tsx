import { Component, Element, Event, h, Host, Prop, State, type EventEmitter } from '@stencil/core';
import '../gt-range/gt-range';

export interface GtSliderFieldChangeDetail {
  value: number;
}

@Component({ tag: 'gt-slider-field', shadow: true, styleUrl: 'gt-slider-field.css' })
export class GtSliderField {
  @Element() host!: HTMLElement;
  @Prop({ mutable: true, reflect: true }) value = 0;
  @Prop({ reflect: true }) min = 0;
  @Prop({ reflect: true }) max = 100;
  @Prop({ reflect: true }) step = 1;
  @Prop({ reflect: true }) disabled = false;
  @Prop() label = '';
  @Prop({ attribute: 'aria-label' }) ariaLabel = '';
  @Prop({ attribute: 'value-text' }) valueText = '';
  @Prop() unit = '';

  @Event({ eventName: 'gt-change', bubbles: true, composed: true })
  change!: EventEmitter<GtSliderFieldChangeDetail>;

  @State() private hasLabelSlot = false;
  private boundRange?: HTMLElement;
  connectedCallback(): void {
    this.bindRange();
  }
  componentDidLoad(): void {
    this.syncLabelSlot();
    this.bindRange();
  }
  componentDidRender(): void {
    this.bindRange();
  }
  private bindRange(): void {
    const range = this.host.shadowRoot?.querySelector<HTMLElement>('gt-range');
    if (range === this.boundRange) return;
    this.boundRange?.removeEventListener('gt-change', this.handleChange);
    range?.addEventListener('gt-change', this.handleChange);
    this.boundRange = range ?? undefined;
  }
  disconnectedCallback(): void {
    this.boundRange?.removeEventListener('gt-change', this.handleChange);
    this.boundRange = undefined;
  }
  private syncLabelSlot = (): void => {
    this.hasLabelSlot = Array.from(this.host.children).some(
      (child) => child.getAttribute('slot') === 'label'
    );
  };

  private handleChange = (event: Event): void => {
    event.stopPropagation();
    const detail = (event as CustomEvent<GtSliderFieldChangeDetail>).detail;
    const value = Number(detail.value);
    this.value = value;
    this.change.emit({ value });
  };

  render() {
    const displayValue = this.valueText || `${this.value}${this.unit}`;
    return (
      <Host>
        <label part="base">
          <span part="label" hidden={!this.label && !this.hasLabelSlot}>
            <slot name="label" onSlotchange={this.syncLabelSlot}>
              {this.label}
            </slot>
          </span>
          <span part="control">
            <gt-range
              exportparts="track, fill, input, thumb"
              value={this.value}
              min={this.min}
              max={this.max}
              step={this.step}
              disabled={this.disabled}
              aria-label={this.ariaLabel || this.label || undefined}
            />
            <span part="value">
              <slot name="value">{displayValue}</slot>
            </span>
          </span>
        </label>
      </Host>
    );
  }
}
