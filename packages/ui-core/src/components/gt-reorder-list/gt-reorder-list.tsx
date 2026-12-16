import { Component, Element, Event, Prop, State, Watch, h, type EventEmitter } from '@stencil/core';
import { LayoutMotion } from '../../utils/motion';

@Component({ tag: 'gt-reorder-list', shadow: true, styleUrl: 'gt-reorder-list.css' })
export class GtReorderList {
  @Element() element!: HTMLElement;
  private layout = new LayoutMotion();
  private rows() {
    return Array.from(this.element.shadowRoot!.querySelectorAll<HTMLElement>('[data-key]'));
  }
  @Watch('items') captureRows() {
    if (this.element.isConnected) this.layout.capture(this.rows());
  }
  componentDidUpdate() {
    this.layout.play(this.element, this.rows());
    if (this.focusId !== undefined) {
      this.rows()
        .find((el) => el.dataset.key === this.focusId)
        ?.querySelector('button')
        ?.focus();
      this.focusId = undefined;
    }
  }
  disconnectedCallback() {
    this.layout.destroy();
    this.clear();
  }

  @Prop({ mutable: true }) items: { id: string; label: string }[] = [];
  @Prop() label = '调整顺序';
  @Event({ eventName: 'gt-reorder' }) reorder!: EventEmitter<{
    id: string;
    from: number;
    to: number;
    order: string[];
  }>;
  @State() private target?: string;
  private dragged?: string;
  @State() private message = '';
  private move(from: number, to: number) {
    if (from < 0 || to < 0 || to >= this.items.length || from === to) return;
    const items = [...this.items];
    const [item] = items.splice(from, 1);
    items.splice(to, 0, item);
    this.items = items;
    this.message = `${item.label} 已移至第 ${to + 1} 项`;
    this.reorder.emit({ id: item.id, from, to, order: items.map((row) => row.id) });
  }
  private clear = () => {
    this.dragged = undefined;
    this.target = undefined;
  };
  private focusId?: string;
  private key = (e: KeyboardEvent, index: number) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const to = index + (e.key === 'ArrowUp' ? -1 : 1);
    if (!this.items[to]) return;
    this.focusId = this.items[index].id;
    this.move(index, to);
  };
  render() {
    return (
      <div>
        <ol part="list" aria-label={this.label}>
          {this.items.map((item, i) => (
            <li
              part="row"
              key={item.id}
              data-key={item.id}
              draggable={true}
              class={{ target: this.target === item.id }}
              onDragStart={(e) => {
                this.dragged = item.id;
                e.dataTransfer?.setData('text/plain', item.label);
              }}
              onDragEnd={this.clear}
              onDragOver={(e) => {
                if (this.dragged !== undefined) {
                  e.preventDefault();
                  this.target = item.id;
                }
              }}
              onDrop={(e) => {
                if (this.dragged === undefined) return;
                e.preventDefault();
                this.move(
                  this.items.findIndex((row) => row.id === this.dragged),
                  i
                );
                this.clear();
              }}
            >
              <button
                type="button"
                part="handle"
                onKeyDown={(e) => this.key(e, i)}
                aria-label={`${item.label}，上下键调整顺序`}
              >
                ⠿
              </button>
              <span>{item.label}</span>
              <button
                type="button"
                aria-label={`上移 ${item.label}`}
                disabled={!i}
                onClick={() => this.move(i, i - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`下移 ${item.label}`}
                disabled={i === this.items.length - 1}
                onClick={() => this.move(i, i + 1)}
              >
                ↓
              </button>
            </li>
          ))}
        </ol>
        <small role="status">{this.message}</small>
      </div>
    );
  }
}
