import { Component, Element, Event, Prop, State, Watch, h, type EventEmitter } from '@stencil/core';
import { LayoutMotion } from '../../utils/motion';

@Component({ tag: 'gt-command-palette', shadow: true, styleUrl: 'gt-command-palette.css' })
export class GtCommandPalette {
  @Element() element!: HTMLElement;
  private layout = new LayoutMotion();
  private rows() {
    return Array.from(this.element.shadowRoot!.querySelectorAll<HTMLElement>('[data-key]'));
  }
  private reveal = false;
  @Watch('items') @Watch('query') captureRows() {
    if (this.element.isConnected) this.layout.capture(this.rows());
  }
  componentDidUpdate() {
    this.layout.play(this.element, this.rows());
    if (this.reveal) {
      this.rows()[this.active]?.scrollIntoView?.({ block: 'nearest' });
      this.reveal = false;
    }
  }
  disconnectedCallback() {
    this.layout.destroy();
  }

  @Prop() items: { id: string; label: string; keywords?: string }[] = [];
  @Prop() placeholder = '搜索命令';
  @State() private query = '';
  @State() private active = 0;
  @Event({ eventName: 'gt-activate' }) activate!: EventEmitter<{ id: string }>;
  @Event({ eventName: 'gt-close' }) close!: EventEmitter<void>;
  private get matches() {
    const q = this.query.trim().toLowerCase();
    return this.items.filter((i) => `${i.label} ${i.keywords || ''}`.toLowerCase().includes(q));
  }
  private navigate = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const matches = this.matches;
    const count = matches.length;
    if (e.key === 'Escape') {
      if (this.query) {
        this.query = '';
        this.active = 0;
        this.reveal = true;
      } else this.close.emit();
      return;
    }
    if (!count) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      this.activate.emit({ id: matches[Math.min(this.active, count - 1)].id });
      return;
    }
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    this.reveal = true;
    this.active =
      (Math.min(count - 1, this.active) + (e.key === 'ArrowUp' ? -1 : 1) + count) % count;
  };
  render() {
    const items = this.matches;
    const index = Math.min(items.length - 1, this.active);
    return (
      <section part="panel">
        <input
          type="text"
          role="combobox"
          aria-label={this.placeholder}
          aria-controls="commands"
          aria-expanded="true"
          aria-activedescendant={index < 0 ? undefined : `cmd-${index}`}
          part="search"
          placeholder={this.placeholder}
          value={this.query}
          onInput={(e) => {
            this.query = (e.target as HTMLInputElement).value;
            this.active = 0;
            this.reveal = true;
          }}
          onKeyDown={this.navigate}
        />
        <div role="listbox" part="list" id="commands" aria-label={this.placeholder}>
          {index >= 0 && (
            <i part="indicator" style={{ transform: `translateY(${index * 100}%)` }} />
          )}
          {items.map((item, i) => (
            <div
              part="command"
              role="option"
              aria-selected={String(i === index)}
              id={`cmd-${i}`}
              key={item.id}
              data-key={item.id}
              onPointerMove={() => (this.active = i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => this.activate.emit({ id: item.id })}
            >
              {item.label}
            </div>
          ))}
        </div>
        {index < 0 && <p role="status">没有匹配的命令</p>}
      </section>
    );
  }
}
