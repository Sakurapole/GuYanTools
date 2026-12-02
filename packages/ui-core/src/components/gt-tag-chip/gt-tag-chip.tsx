import { Component, Event, h, Host, Prop, type EventEmitter } from '@stencil/core';
@Component({ tag: 'gt-tag-chip', shadow: true, styleUrl: 'gt-tag-chip.css' })
export class GtTagChip {
  @Prop() label = '';
  @Prop() color = 'var(--primary-color, var(--gt-color-primary))';
  @Prop({ reflect: true }) subtle = false;
  @Prop({ reflect: true }) removable = false;
  @Event({ eventName: 'gt-remove', bubbles: true, composed: true })
  removeEvent!: EventEmitter<void>;
  render() {
    return (
      <Host>
        <span
          part="base"
          class={`ui-tag-chip ${this.subtle ? 'ui-tag-chip--subtle' : ''} ${this.removable ? 'ui-tag-chip--removable' : ''}`}
          style={{ '--tag-chip-color': this.color }}
          title={this.label}
        >
          <span part="dot" class="ui-tag-chip__dot" />
          <span part="label" class="ui-tag-chip__label">
            {this.label}
          </span>
          {this.removable ? (
            <button
              part="remove"
              class="ui-tag-chip__remove"
              type="button"
              aria-label={`删除标签 ${this.label}`}
              onClick={(event) => {
                event.stopPropagation();
                this.removeEvent.emit();
              }}
            >
              <svg
                viewBox="0 0 16 16"
                width="11"
                height="11"
                fill="none"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path d="m4 4 8 8m0-8-8 8" />
              </svg>
            </button>
          ) : null}
        </span>
      </Host>
    );
  }
}
