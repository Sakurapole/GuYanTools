import { Component, Event, Listen, Prop, State, Watch, h, type EventEmitter } from '@stencil/core';

@Component({ tag: 'gt-action-confirm', shadow: true, styleUrl: 'gt-action-confirm.css' })
export class GtActionConfirm {
  @Prop() label = '长按确认';
  @Prop() holdMs = 900;
  @Prop({ reflect: true }) disabled = false;
  @State() private holding = false;
  @Event({ eventName: 'gt-confirm' }) confirm!: EventEmitter<void>;
  private timer?: number;
  private pointer?: number;
  private key?: string;
  private get delay() {
    return Number.isFinite(this.holdMs) ? Math.max(300, this.holdMs) : 900;
  }
  @Watch('disabled') @Watch('holdMs') cancel() {
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    this.timer = undefined;
    this.pointer = undefined;
    this.key = undefined;
    this.holding = false;
  }
  private begin = (e: PointerEvent | KeyboardEvent) => {
    if (this.disabled || this.holding) return;
    if ('pointerId' in e) {
      if (e.button !== 0 || !e.isPrimary) return;
      this.pointer = e.pointerId;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } else {
      if (!['Enter', ' '].includes(e.key) || e.repeat) return;
      e.preventDefault();
      this.key = e.key;
    }
    this.holding = true;
    this.timer = window.setTimeout(() => {
      this.cancel();
      if (!this.disabled) this.confirm.emit();
    }, this.delay);
  };
  private end = (e: PointerEvent) => {
    if (this.pointer === e.pointerId) this.cancel();
  };
  private move = (e: PointerEvent) => {
    if (this.pointer !== e.pointerId) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      this.end(e);
  };
  @Listen('blur', { target: 'window' })
  @Listen('visibilitychange', { target: 'document' })
  interrupt() {
    this.cancel();
  }
  disconnectedCallback() {
    this.cancel();
  }
  render() {
    return (
      <button
        type="button"
        part="button"
        disabled={this.disabled}
        aria-label={`${this.label}，按住 ${this.delay} 毫秒`}
        class={{ holding: this.holding }}
        style={{ '--hold': `${this.delay}ms` }}
        onPointerDown={this.begin}
        onPointerMove={this.move}
        onPointerUp={this.end}
        onPointerCancel={this.end}
        onLostPointerCapture={this.end}
        onKeyDown={(e) => {
          if (e.key === 'Escape') this.cancel();
          else this.begin(e);
        }}
        onKeyUp={(e) => {
          if (e.key === this.key) this.cancel();
        }}
        onBlur={() => this.cancel()}
      >
        <i part="fill" />
        {this.holding ? '保持按住…' : this.label}
      </button>
    );
  }
}
