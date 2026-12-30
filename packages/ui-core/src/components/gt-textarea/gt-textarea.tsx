import { Component, Element, Event, h, Host, Prop, type EventEmitter } from '@stencil/core';

import type { GtValueChangeDetail } from '../gt-input/gt-input';

@Component({ tag: 'gt-textarea', shadow: true, styleUrl: 'gt-textarea.css' })
export class GtTextarea {
  @Prop({ mutable: true, reflect: true }) value = '';
  @Prop() placeholder = '';
  @Prop({ attribute: 'aria-label' }) ariaLabel = '';
  @Prop({ reflect: true }) disabled = false;
  @Prop({ attribute: 'readonly', reflect: true }) readOnly = false;
  @Prop() rows?: number;
  @Prop({ attribute: 'spellcheck' }) spellCheck?: boolean | 'true' | 'false';
  @Prop({ attribute: 'autocorrect' }) autoCorrect?: string;
  @Prop() autocapitalize = '';
  @Prop({ attribute: 'maxlength' }) maxLength?: number;
  @Prop({ reflect: true }) resize: 'none' | 'both' | 'horizontal' | 'vertical' = 'vertical';

  @Event({ eventName: 'gt-input', bubbles: true, composed: true })
  input!: EventEmitter<GtValueChangeDetail>;
  @Event({ eventName: 'gt-change', bubbles: true, composed: true })
  change!: EventEmitter<GtValueChangeDetail>;

  @Element() host!: HTMLElement & { select?: () => Promise<void> };
  private textareaElement?: HTMLTextAreaElement;

  componentDidRender(): void {
    // Keep enumerated values on attributes instead of coercing them through boolean DOM properties.
    for (const [attribute, value] of [
      ['spellcheck', this.spellCheck],
      ['autocorrect', this.autoCorrect],
    ] as const) {
      if (value === undefined) this.textareaElement?.removeAttribute(attribute);
      else this.textareaElement?.setAttribute(attribute, String(value));
    }
  }

  componentDidLoad(): void {
    Object.assign(this.host, {
      focus: async () => {
        this.textareaElement?.focus();
      },
      select: async () => {
        if (typeof this.textareaElement?.select === 'function') this.textareaElement.select();
      },
    });
  }

  private updateValue(value: string, event: 'input' | 'change'): void {
    this.value = value;
    (event === 'input' ? this.input : this.change).emit({ value });
  }

  render() {
    return (
      <Host>
        <div part="base">
          <textarea
            part="control"
            ref={(element) => {
              this.textareaElement = element;
            }}
            disabled={this.disabled}
            aria-label={this.ariaLabel || undefined}
            id={this.host.id || undefined}
            maxLength={this.maxLength}
            placeholder={this.placeholder}
            readOnly={this.readOnly}
            rows={this.rows}
            autocapitalize={this.autocapitalize}
            value={this.value}
            onInput={(event) =>
              this.updateValue((event.target as HTMLTextAreaElement).value, 'input')
            }
            onChange={(event) =>
              this.updateValue((event.target as HTMLTextAreaElement).value, 'change')
            }
          />
        </div>
      </Host>
    );
  }
}
