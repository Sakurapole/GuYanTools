import { Component, Event, Prop, h, type EventEmitter } from '@stencil/core';

@Component({ tag: 'gt-expandable-card', shadow: true, styleUrl: 'gt-expandable-card.css' })
export class GtExpandableCard {
  @Prop({ mutable: true, reflect: true }) expanded = false;
  @Prop() heading = '详情';
  @Event({ eventName: 'gt-expanded-change' }) change!: EventEmitter<{ expanded: boolean }>;
  private toggle = () => {
    this.expanded = !this.expanded;
    this.change.emit({ expanded: this.expanded });
  };
  render() {
    return (
      <article part="card">
        <button
          part="trigger"
          type="button"
          aria-expanded={String(this.expanded)}
          aria-controls="content"
          onClick={this.toggle}
        >
          <slot name="heading">{this.heading}</slot>
          <i aria-hidden="true">›</i>
        </button>
        <div part="body" id="content" inert={!this.expanded} aria-hidden={String(!this.expanded)}>
          <section>
            <div>
              <slot />
            </div>
          </section>
        </div>
      </article>
    );
  }
}
