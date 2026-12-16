import { Component, Element, Event, Prop, h, type EventEmitter } from '@stencil/core';

@Component({ tag: 'gt-magnetic-dock', shadow: true, styleUrl: 'gt-magnetic-dock.css' })
export class GtMagneticDock {
  @Element() element!: HTMLElement;
  @Prop() items: { id: string; label: string; icon?: string }[] = [];
  @Prop() label = '快捷工具';
  @Event({ eventName: 'gt-activate' }) activate!: EventEmitter<{ id: string }>;
  private buttons() {
    return Array.from(this.element.shadowRoot!.querySelectorAll('button'));
  }
  private magnify = (x?: number) => {
    const buttons = this.buttons();
    const sizes = buttons.map((button) => {
      const r = button.getBoundingClientRect();
      return x === undefined ? 0 : Math.max(0, 1 - Math.abs(r.left + r.width / 2 - x) / 90);
    });
    buttons.forEach((b, i) => b.style.setProperty('--weight', String(sizes[i])));
  };
  render() {
    return (
      <div
        part="dock"
        role="group"
        aria-label={this.label}
        onPointerMove={(e) => this.magnify(e.clientX)}
        onPointerLeave={() => this.magnify()}
        onFocusout={() => this.magnify()}
      >
        {this.items.map((item) => (
          <button
            type="button"
            key={item.id}
            part="item"
            aria-label={item.label}
            title={item.label}
            onFocus={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              this.magnify(r.left + r.width / 2);
            }}
            onClick={() => this.activate.emit({ id: item.id })}
          >
            <span part="icon">{item.icon || item.label}</span>
          </button>
        ))}
      </div>
    );
  }
}
