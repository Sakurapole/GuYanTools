import {
  Component,
  Element,
  Event,
  h,
  Host,
  Prop,
  State,
  Watch,
  type EventEmitter,
} from '@stencil/core';
import { SuggestionPopup } from './suggestion-popup';
export interface GtSuggestValueDetail {
  value: string;
}
@Component({ tag: 'gt-suggest-input', shadow: true, styleUrl: 'gt-suggest-input.css' })
export class GtSuggestInput {
  @Prop({ mutable: true }) value = '';
  @Prop() suggestions: string[] = [];
  @Prop() placeholder = '';
  @Prop({ reflect: true }) disabled = false;
  @Prop({ reflect: true }) size: 'sm' | 'md' | 'lg' = 'md';
  @Prop({ attribute: 'spellcheck' }) spellCheck?: boolean | 'true' | 'false';
  @Prop({ attribute: 'autocorrect' }) autoCorrect?: string;
  @Prop() autocapitalize = '';
  @Element() host!: HTMLElement;
  @State() private opened = false;
  @Event({ eventName: 'gt-input', bubbles: true, composed: true })
  inputEvent!: EventEmitter<GtSuggestValueDetail>;
  @Event({ eventName: 'gt-select', bubbles: true, composed: true })
  selectEvent!: EventEmitter<GtSuggestValueDetail>;
  @Event({ eventName: 'gt-enter', bubbles: true, composed: true })
  enterEvent!: EventEmitter<GtSuggestValueDetail>;
  @Event({ eventName: 'gt-focus', bubbles: true, composed: true }) focusEvent!: EventEmitter<void>;
  @Event({ eventName: 'gt-blur', bubbles: true, composed: true }) blurEvent!: EventEmitter<void>;
  private input?: HTMLInputElement;
  private boundInput?: HTMLInputElement;
  connectedCallback(): void {
    this.bindInputKeydown();
  }
  componentDidLoad(): void {
    this.bindInputKeydown();
  }
  componentDidRender(): void {
    this.syncWritingAttributes();
    this.bindInputKeydown();
  }
  private syncWritingAttributes(): void {
    if (!this.input) return;
    // Chromium exposes these as boolean properties; JSX string assignment would coerce "false"/"off" to true.
    for (const [name, value] of [
      ['spellcheck', this.spellCheck],
      ['autocorrect', this.autoCorrect],
    ] as const) {
      if (value == null) this.input.removeAttribute(name);
      else this.input.setAttribute(name, String(value));
    }
  }
  private bindInputKeydown(): void {
    if (this.boundInput === this.input) return;
    this.boundInput?.removeEventListener('keydown', this.onKeydown);
    this.input?.addEventListener('keydown', this.onKeydown);
    this.boundInput = this.input;
  }
  private popup?: SuggestionPopup;
  private blurTimer?: ReturnType<typeof setTimeout>;
  private normalized(): string[] {
    return [...new Set(this.suggestions.filter(Boolean))];
  }
  disconnectedCallback(): void {
    this.boundInput?.removeEventListener('keydown', this.onKeydown);
    this.boundInput = undefined;
    this.clearBlur();
    this.close();
  }
  @Watch('suggestions') suggestionsChanged(): void {
    if (this.opened) this.show();
  }
  @Watch('disabled') disabledChanged(): void {
    if (this.disabled) this.close();
  }
  private clearBlur(): void {
    if (this.blurTimer !== undefined) clearTimeout(this.blurTimer);
    this.blurTimer = undefined;
  }
  private close = (): void => {
    this.opened = false;
    this.popup?.destroy();
    this.popup = undefined;
  };
  private show(): void {
    const options = this.normalized();
    if (this.disabled || !options.length || !this.input) {
      this.close();
      return;
    }
    this.opened = true;
    this.popup ??= new SuggestionPopup(
      this.host,
      this.input,
      'suggest',
      (option) => this.select(option.value),
      this.close
    );
    this.popup.show(
      options.map((value) => ({ label: value, value })),
      0,
      this.value
    );
  }
  private select(value: string): void {
    this.value = value;
    this.inputEvent.emit({ value });
    this.selectEvent.emit({ value });
    this.close();
  }
  private onKeydown = (event: KeyboardEvent): void => {
    if (this.disabled || event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const wasOpen = this.opened;
      if (!wasOpen) {
        this.show();
        if (event.key === 'ArrowUp') this.popup?.highlight(this.normalized().length - 1);
      } else this.popup?.move(event.key === 'ArrowDown' ? 1 : -1, true);
    } else if ((event.key === 'Enter' || event.key === 'Tab') && this.opened) {
      if (this.popup?.selectActive()) event.preventDefault();
    } else if (event.key === 'Enter') this.enterEvent.emit({ value: this.value });
    else if (event.key === 'Escape') this.close();
  };
  render() {
    return (
      <Host>
        <div part="base">
          <input
            part="control"
            ref={(element) => {
              this.input = element;
            }}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={String(this.opened)}
            aria-controls={this.opened ? this.popup?.id : undefined}
            value={this.value}
            placeholder={this.placeholder}
            disabled={this.disabled}
            autocapitalize={this.autocapitalize}
            onInput={(event) => {
              this.value = (event.target as HTMLInputElement).value;
              this.inputEvent.emit({ value: this.value });
              this.show();
            }}
            onFocus={() => {
              this.clearBlur();
              this.focusEvent.emit();
              this.show();
            }}
            onBlur={() => {
              this.clearBlur();
              this.blurTimer = setTimeout(() => {
                this.close();
                this.blurEvent.emit();
              }, 120);
            }}
          />
        </div>
      </Host>
    );
  }
}
