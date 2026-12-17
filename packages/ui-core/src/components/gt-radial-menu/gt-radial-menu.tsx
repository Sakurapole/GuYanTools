import { Component, Element, Event, Prop, h, type EventEmitter } from '@stencil/core';

@Component({ tag: 'gt-radial-menu', shadow: true, styleUrl: 'gt-radial-menu.css' })
export class GtRadialMenu {
  @Element() element!: HTMLElement;
  @Prop() label = '工具';
  @Prop() items: { id: string; label: string; icon?: string }[] = [];
  @Prop({ mutable: true, reflect: true }) open = false;
  @Event({ eventName: 'gt-activate' }) activate!: EventEmitter<{ id: string }>;
  private trigger?: HTMLButtonElement;
  private close = () => {
    this.open = false;
    this.trigger?.focus();
  };
  private navigate = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      this.close();
      return;
    }
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key) || !this.open) return;
    const root = this.element.shadowRoot!;
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[part=item]'));
    if (!buttons.length) return;
    e.preventDefault();
    const index = buttons.indexOf(root.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' || e.key === 'ArrowRight';
    buttons[
      index < 0
        ? next
          ? 0
          : buttons.length - 1
        : (index + (next ? 1 : -1) + buttons.length) % buttons.length
    ].focus();
  };
  render() {
    const n = this.items.length;
    return (
      <div
        part="stage"
        class={{ dense: n > 9 }}
        role="group"
        aria-label={this.label}
        onKeyDown={this.navigate}
        onFocusout={(e) => {
          if (!this.element.shadowRoot?.contains(e.relatedTarget as Node | null)) this.open = false;
        }}
      >
        <button
          type="button"
          part="trigger"
          ref={(el) => (this.trigger = el)}
          aria-expanded={String(this.open)}
          onClick={() => (this.open = !this.open)}
        >
          {this.label}
        </button>
        {this.items.map((item, i) => {
          const a = (2 * Math.PI * i) / n;
          return (
            <button
              part="item"
              key={item.id}
              type="button"
              title={item.label}
              aria-label={item.label}
              disabled={!this.open}
              aria-hidden={String(!this.open)}
              style={{ '--dx': `${Math.sin(a) * 94}px`, '--dy': `${-Math.cos(a) * 94}px` }}
              onClick={() => {
                this.close();
                this.activate.emit({ id: item.id });
              }}
            >
              {item.icon || item.label}
            </button>
          );
        })}
      </div>
    );
  }
}
