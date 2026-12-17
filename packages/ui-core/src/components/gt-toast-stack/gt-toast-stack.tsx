import { Component, Element, Event, Prop, h, type EventEmitter } from '@stencil/core';
import { LayoutMotion } from '../../utils/motion';

@Component({ tag: 'gt-toast-stack', shadow: true, styleUrl: 'gt-toast-stack.css' })
export class GtToastStack {
  @Element() element!: HTMLElement;
  private layout = new LayoutMotion();
  private focusIndex?: number;
  private rows() {
    return Array.from(this.element.shadowRoot!.querySelectorAll<HTMLElement>('[data-key]'));
  }
  componentWillUpdate() {
    this.layout.capture(this.rows());
  }
  componentDidUpdate() {
    const rows = this.rows();
    this.layout.play(this.element, rows);
    if (this.focusIndex !== undefined) {
      rows[Math.min(this.focusIndex, rows.length - 1)]
        ?.querySelector<HTMLButtonElement>('button:last-child')
        ?.focus({ preventScroll: true });
      this.focusIndex = undefined;
    }
  }
  disconnectedCallback() {
    this.layout.destroy();
    this.focusIndex = undefined;
  }

  @Prop({ mutable: true }) items: { id: string; message: string; undoLabel?: string }[] = [];
  @Prop({ mutable: true, reflect: true }) expanded = false;
  @Event({ eventName: 'gt-dismiss' }) dismiss!: EventEmitter<{ id: string; undo: boolean }>;
  private remove(id: string, undo: boolean) {
    if (this.element.shadowRoot?.activeElement?.closest('article')?.dataset.key === id) {
      this.focusIndex = this.items.findIndex((item) => item.id === id);
    }
    this.items = this.items.filter((item) => item.id !== id);
    this.dismiss.emit({ id, undo });
  }
  render() {
    return (
      <section part="stack" aria-label="通知">
        {this.items.length > 1 && (
          <button
            type="button"
            part="toggle"
            aria-expanded={String(this.expanded)}
            onClick={() => (this.expanded = !this.expanded)}
          >
            {this.expanded ? '收起' : '展开'} {this.items.length} 条通知
          </button>
        )}
        <div aria-live="polite" aria-relevant="additions text">
          {this.items.map((item, index) => (
            <article
              part="toast"
              key={item.id}
              data-key={item.id}
              inert={!this.expanded && index > 0}
              hidden={!this.expanded && index >= 3}
              style={{ '--depth': String(index) }}
            >
              <span>{item.message}</span>
              {item.undoLabel && (
                <button type="button" onClick={() => this.remove(item.id, true)}>
                  {item.undoLabel}
                </button>
              )}
              <button
                type="button"
                aria-label="关闭通知"
                onClick={() => this.remove(item.id, false)}
              >
                ×
              </button>
            </article>
          ))}
        </div>
      </section>
    );
  }
}
