import { Component, Event, h, Host, Prop, type EventEmitter } from '@stencil/core';
export interface GtColorChangeDetail {
  value: string;
}
@Component({ tag: 'gt-color-picker', shadow: true, styleUrl: 'gt-color-picker.css' })
export class GtColorPicker {
  @Prop({ mutable: true }) value = '';
  @Prop() swatches: string[] = [];
  @Prop() label = '';
  @Prop() ariaLabel = '';
  @Prop() placeholder = '#ffffff';
  @Prop() allowTransparent = false;
  @Prop() allowEmpty = false;
  @Prop() showInput = true;
  @Prop({ reflect: true }) size: 'sm' | 'md' = 'sm';
  @Event({ eventName: 'gt-change', bubbles: true, composed: true })
  change!: EventEmitter<GtColorChangeDetail>;
  private commit(value: string): void {
    this.value = value.trim();
    this.change.emit({ value: this.value });
  }
  private nativeValue(): string {
    const value = this.value.trim();
    if (/^#[0-9a-f]{6}$/i.test(value)) return value;
    if (/^#[0-9a-f]{3}$/i.test(value))
      return (
        '#' +
        value
          .slice(1)
          .split('')
          .map((char) => char + char)
          .join('')
      );
    return '#ffffff';
  }
  private async pickFromScreen(): Promise<void> {
    const ctor = (
      window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }
    ).EyeDropper;
    if (!ctor) return;
    try {
      this.commit((await new ctor().open()).sRGBHex);
    } catch {
      /* Native cancellation is expected. */
    }
  }
  render() {
    const value = this.value.trim();
    const swatches = [
      ...new Set(
        (this.allowTransparent ? ['transparent', ...this.swatches] : this.swatches).filter(Boolean)
      ),
    ];
    return (
      <Host>
        <div part="base" class={`ui-color-picker ui-color-picker--${this.size}`}>
          {this.label ? (
            <span part="label" class="ui-color-picker__label">
              {this.label}
            </span>
          ) : null}
          <span part="body" class="ui-color-picker__body">
            {swatches.length ? (
              <span
                part="swatches"
                class="ui-color-picker__swatches"
                role="listbox"
                aria-label={this.ariaLabel || this.label || '颜色选择'}
              >
                {swatches.map((color) => (
                  <button
                    part="swatch"
                    data-value={color}
                    class={`ui-color-picker__swatch ${value === color ? 'ui-color-picker__swatch--active' : ''}`}
                    type="button"
                    role="option"
                    aria-selected={String(value === color)}
                    title={color === 'transparent' ? '透明' : color}
                    data-transparent={color === 'transparent' ? '' : undefined}
                    style={{
                      '--gt-color-picker-swatch': color === 'transparent' ? undefined : color,
                    }}
                    onClick={() => this.commit(color)}
                  />
                ))}
              </span>
            ) : null}
            <span part="custom" class="ui-color-picker__custom">
              <input
                part="native"
                class="ui-color-picker__native"
                type="color"
                value={this.nativeValue()}
                aria-label={this.ariaLabel || this.label || '自定义颜色'}
                onInput={(event) => this.commit((event.target as HTMLInputElement).value)}
              />
              {this.showInput ? (
                <gt-input
                  part="input"
                  class="ui-color-picker__input"
                  value={value}
                  placeholder={this.placeholder}
                  size={this.size}
                  onGt-change={(event: CustomEvent) => event.stopPropagation()}
                  onGt-input={(event: CustomEvent<{ value: string }>) => {
                    event.stopPropagation();
                    this.commit(event.detail.value);
                  }}
                />
              ) : null}
              {'EyeDropper' in window ? (
                <button
                  part="eyedropper"
                  class="icon-button"
                  type="button"
                  title="从屏幕取色"
                  onClick={() => void this.pickFromScreen()}
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    aria-hidden="true"
                  >
                    <path d="m9 3 4 4M3 13l2-5 6-6 3 3-6 6z" />
                  </svg>
                </button>
              ) : null}
              {this.allowEmpty && value ? (
                <button
                  part="reset"
                  class="icon-button"
                  type="button"
                  title="重置颜色"
                  onClick={() => this.commit('')}
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M3 7a5 5 0 1 1 1 5M3 3v4h4" />
                  </svg>
                </button>
              ) : null}
            </span>
          </span>
        </div>
      </Host>
    );
  }
}
