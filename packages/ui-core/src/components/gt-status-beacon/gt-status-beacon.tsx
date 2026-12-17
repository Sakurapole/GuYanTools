import { Component, Element, Prop, h } from '@stencil/core';
import { observeMotion } from '../../utils/motion';

@Component({ tag: 'gt-status-beacon', shadow: true, styleUrl: 'gt-status-beacon.css' })
export class GtStatusBeacon {
  @Element() element!: HTMLElement;
  private stop?: () => void;
  connectedCallback() {
    this.stop = observeMotion(this.element);
  }
  disconnectedCallback() {
    this.stop?.();
  }

  @Prop({ reflect: true }) status: 'online' | 'connecting' | 'offline' | 'error' = 'offline';
  @Prop() label = '';
  render() {
    return (
      <span part="base" role="status">
        <i part="dot" />
        {this.label ||
          { online: '已连接', connecting: '连接中', offline: '离线', error: '连接失败' }[
            this.status
          ]}
      </span>
    );
  }
}
