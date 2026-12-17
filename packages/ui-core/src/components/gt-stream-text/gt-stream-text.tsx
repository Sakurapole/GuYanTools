import { Component, Element, Prop, h } from '@stencil/core';
import { observeMotion } from '../../utils/motion';

@Component({ tag: 'gt-stream-text', shadow: true, styleUrl: 'gt-stream-text.css' })
export class GtStreamText {
  @Element() element!: HTMLElement;
  private stop?: () => void;
  connectedCallback() {
    this.stop = observeMotion(this.element);
  }
  disconnectedCallback() {
    this.stop?.();
  }

  @Prop() text = '';
  @Prop() streaming = false;
  @Prop() follow = true;
  @Prop() label = '输出';
  private pinned = true;
  private box?: HTMLElement;
  private track = () => {
    const el = this.box!;
    this.pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 6;
  };
  componentDidRender() {
    if (this.follow && this.pinned && this.box) this.box.scrollTop = this.box.scrollHeight;
  }
  render() {
    return (
      <div
        part="viewport"
        ref={(el) => (this.box = el)}
        role="log"
        aria-label={this.label}
        aria-busy={String(this.streaming)}
        tabIndex={0}
        onScroll={this.track}
      >
        {this.text}
        {this.streaming && <i part="caret" aria-hidden="true" />}
      </div>
    );
  }
}
