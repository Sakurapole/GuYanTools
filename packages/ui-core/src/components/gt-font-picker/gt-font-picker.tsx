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
import { SuggestionPopup, type SuggestionOption } from '../gt-suggest-input/suggestion-popup';
export interface GtFontOption {
  label: string;
  value: string;
}
export interface GtFontChangeDetail {
  value: string;
}
function filterFontOptions(options: GtFontOption[], query: string): GtFontOption[] {
  const term = query.trim().toLocaleLowerCase();
  return term
    ? options.filter((option) => option.label.toLocaleLowerCase().includes(term))
    : options;
}
@Component({ tag: 'gt-font-picker', shadow: true, styleUrl: 'gt-font-picker.css' })
export class GtFontPicker {
  @Prop({ mutable: true }) value = '';
  @Prop() options: GtFontOption[] = [];
  @Element() host!: HTMLElement;
  @State() private opened = false;
  @State() private query = '';
  @Event({ eventName: 'gt-change', bubbles: true, composed: true })
  change!: EventEmitter<GtFontChangeDetail>;
  private input?: HTMLInputElement;
  private boundInput?: HTMLInputElement;
  connectedCallback(): void {
    this.bindInputKeydown();
  }
  componentDidLoad(): void {
    this.bindInputKeydown();
  }
  componentDidRender(): void {
    this.bindInputKeydown();
  }
  private bindInputKeydown(): void {
    if (this.boundInput === this.input) return;
    this.boundInput?.removeEventListener('keydown', this.onKeydown);
    this.input?.addEventListener('keydown', this.onKeydown);
    this.boundInput = this.input;
  }
  private popup?: SuggestionPopup;
  componentWillLoad(): void {
    this.query = this.selectedLabel();
  }
  disconnectedCallback(): void {
    this.boundInput?.removeEventListener('keydown', this.onKeydown);
    this.boundInput = undefined;
    this.close();
  }
  @Watch('value') valueChanged(): void {
    if (!this.opened) this.query = this.selectedLabel();
  }
  @Watch('options') optionsChanged(): void {
    if (this.opened) this.update();
    else this.query = this.selectedLabel();
  }
  private selectedLabel(): string {
    return this.options.find((option) => option.value === this.value)?.label ?? this.value;
  }
  private close = (): void => {
    this.opened = false;
    this.popup?.destroy();
    this.popup = undefined;
    this.query = this.selectedLabel();
  };
  private select = (option: SuggestionOption): void => {
    this.value = option.value;
    this.change.emit({ value: option.value });
    this.close();
  };
  private update(): void {
    if (!this.input) return;
    const matches = filterFontOptions(this.options, this.query);
    this.popup ??= new SuggestionPopup(this.host, this.input, 'font', this.select, this.close);
    this.popup.show(
      matches.slice(0, 80),
      0,
      this.value,
      matches.length ? (matches.length > 80 ? '继续输入以缩小范围' : '') : '没有找到匹配的本机字体'
    );
  }
  private show(): void {
    this.opened = true;
    this.update();
    if (typeof this.input?.select === 'function') this.input.select();
  }
  private onKeydown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    if (event.key === 'Escape' || event.key === 'Tab') {
      this.close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.opened) this.show();
      else this.popup?.move(event.key === 'ArrowDown' ? 1 : -1, false);
    } else if (event.key === 'Enter' && this.opened && this.popup?.selectActive())
      event.preventDefault();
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
            value={this.query}
            type="text"
            aria-label="搜索本机已安装字体"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={String(this.opened)}
            aria-controls={this.opened ? this.popup?.id : undefined}
            placeholder="搜索本机字体"
            onFocus={() => this.show()}
            onBlur={() => this.close()}
            onInput={(event) => {
              this.query = (event.target as HTMLInputElement).value;
              if (!this.opened) this.opened = true;
              this.update();
            }}
          />
        </div>
      </Host>
    );
  }
}
