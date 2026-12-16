import { Component, Element, Event, h, Host, Prop, State, type EventEmitter } from '@stencil/core';

export interface GtTabItem {
  disabled?: boolean;
  label: string;
  value: string;
}

export interface GtTabChangeDetail {
  value: string;
}

@Component({ tag: 'gt-tabs', shadow: true, styleUrl: 'gt-tabs.css' })
export class GtTabs {
  @Prop({ mutable: true, reflect: true }) value = '';
  @Prop({ mutable: true }) items: GtTabItem[] = [];
  @Prop({ reflect: true }) variant: 'line' | 'segmented' = 'line';
  @Prop({ reflect: true }) size: 'sm' | 'md' | 'lg' = 'md';
  @Prop({ reflect: true }) stretch = false;

  @Event({ eventName: 'gt-change', bubbles: true, composed: true })
  change!: EventEmitter<GtTabChangeDetail>;

  @Element() host!: HTMLElement;
  @State() private indicatorStyle = 'opacity: 0;';
  private indicatorVariant = this.variant;
  private resizeObserver?: ResizeObserver;

  connectedCallback(): void {
    queueMicrotask(() => {
      if (this.host.isConnected) this.connectIndicator();
    });
  }

  componentDidLoad(): void {
    this.connectIndicator();
  }

  private connectIndicator(): void {
    this.host.shadowRoot?.addEventListener('keydown', this.handleKeyDown);
    this.updateIndicator();
    if (!this.resizeObserver && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.updateIndicator);
      this.resizeObserver.observe(this.host);
    }
    window.addEventListener('resize', this.updateIndicator);
  }

  componentDidRender(): void {
    this.host.shadowRoot?.addEventListener('keydown', this.handleKeyDown);
    this.updateIndicator();
  }

  disconnectedCallback(): void {
    this.host.shadowRoot?.removeEventListener('keydown', this.handleKeyDown);
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    window.removeEventListener('resize', this.updateIndicator);
  }

  private updateIndicator = (): void => {
    const root = this.host.shadowRoot?.querySelector<HTMLElement>('[role="tablist"]');
    const activeTab = root?.querySelector<HTMLElement>('button[aria-selected="true"]');
    if (!root || !activeTab) {
      if (this.indicatorStyle !== 'opacity: 0;') this.indicatorStyle = 'opacity: 0;';
      return;
    }

    const rootRect = root.getBoundingClientRect();
    const activeRect = activeTab.getBoundingClientRect();
    // The absolute containing block starts inside the border. Keep segmented corners unscaled.
    const offset = activeRect.left - rootRect.left - root.clientLeft;
    const line = this.variant === 'line';
    const nextStyle = `opacity: 1; width: ${line ? 1 : activeRect.width}px; transform: translate3d(${offset}px, 0, 0) scaleX(${line ? activeRect.width : 1});`;
    // A new element prevents mixing the old scale with the new intrinsic width.
    this.indicatorVariant = this.variant;
    if (this.indicatorStyle !== nextStyle) this.indicatorStyle = nextStyle;
  };

  private select(item: GtTabItem): void {
    if (item.disabled || item.value === this.value) return;
    this.value = item.value;
    this.change.emit({ value: item.value });
  }

  private handleKeyDown = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[role="tab"]');
    const item = this.items.find((tab) => tab.value === button?.dataset.value);
    const enabled = this.items.filter((tab) => !tab.disabled);
    if (
      !item ||
      item.disabled ||
      !enabled.length ||
      !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(keyboard.key)
    )
      return;
    event.preventDefault();
    const current = enabled.indexOf(item);
    const index =
      keyboard.key === 'Home'
        ? 0
        : keyboard.key === 'End'
          ? enabled.length - 1
          : (current + (keyboard.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length;
    const next = enabled[index];
    this.select(next);
    this.host.shadowRoot
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [this.items.indexOf(next)]?.focus();
  };

  render() {
    const tabStop =
      this.items.find((item) => item.value === this.value && !item.disabled) ??
      this.items.find((item) => !item.disabled);
    return (
      <Host>
        <div part="base" role="tablist">
          {this.items.map((item) => (
            <button
              part={item.value === this.value ? 'tab selected-tab' : 'tab'}
              aria-selected={String(item.value === this.value)}
              data-value={item.value}
              disabled={item.disabled}
              tabIndex={item === tabStop ? 0 : -1}
              role="tab"
              type="button"
              onClick={() => this.select(item)}
            >
              {item.label}
            </button>
          ))}
          <span
            key={this.indicatorVariant}
            part="indicator"
            class="indicator"
            style={{ cssText: this.indicatorStyle }}
          />
        </div>
      </Host>
    );
  }
}
