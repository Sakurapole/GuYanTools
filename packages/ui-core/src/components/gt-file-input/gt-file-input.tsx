import { Component, Element, Event, h, Host, Method, Prop, type EventEmitter } from '@stencil/core';
export interface GtFileChangeDetail {
  event: globalThis.Event;
}
@Component({ tag: 'gt-file-input', shadow: true, styleUrl: 'gt-file-input.css' })
export class GtFileInput {
  @Prop() accept = '';
  @Prop({ reflect: true }) multiple = false;
  @Prop({ reflect: true }) disabled = false;
  @Element() host!: HTMLElement;
  @Event({ eventName: 'gt-change', bubbles: true, composed: true })
  change!: EventEmitter<GtFileChangeDetail>;
  private input?: HTMLInputElement;
  componentDidLoad(): void {
    this.host.click = () => this.input?.click();
  }
  @Method() async open(): Promise<void> {
    this.input?.click();
  }
  @Method() async clear(): Promise<void> {
    if (this.input) this.input.value = '';
  }
  @Method() async files(): Promise<FileList | null> {
    return this.input?.files ?? null;
  }
  @Method() async getInput(): Promise<HTMLInputElement | null> {
    return this.input ?? null;
  }
  render() {
    return (
      <Host>
        <input
          part="control"
          ref={(element) => {
            this.input = element;
          }}
          type="file"
          accept={this.accept || undefined}
          multiple={this.multiple}
          disabled={this.disabled}
          onChange={(event) => {
            this.change.emit({ event });
          }}
        />
      </Host>
    );
  }
}
