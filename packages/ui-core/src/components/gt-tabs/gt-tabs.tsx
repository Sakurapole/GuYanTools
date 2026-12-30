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
  @Prop({ reflect: true }) variant: 'line' | 'segmented' | 'scrollable' = 'line';
  @Prop({ reflect: true }) size: 'sm' | 'md' | 'lg' = 'md';
  @Prop({ reflect: true }) stretch = false;
  @Prop({ attribute: 'aria-label' }) ariaLabel = '';

  @Event({ eventName: 'gt-change', bubbles: true, composed: true })
  change!: EventEmitter<GtTabChangeDetail>;

  @Element() host!: HTMLElement;
  @State() private indicatorStyle = 'opacity: 0;';
  @State() private scrollPosition: 'none' | 'start' | 'middle' | 'end' = 'none';
  private indicatorVariant = this.variant;
  private resizeObserver?: ResizeObserver;
  private viewport?: HTMLDivElement;
  private tabList?: HTMLDivElement;
  private revealedValue?: string;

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
    this.revealSelectedTab();
  }

  disconnectedCallback(): void {
    this.host.shadowRoot?.removeEventListener('keydown', this.handleKeyDown);
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    window.removeEventListener('resize', this.updateIndicator);
  }

  private updateIndicator = (): void => {
    if (this.variant === 'scrollable') {
      this.updateScrollPosition();
      return;
    }
    const root = this.host.shadowRoot?.querySelector<HTMLElement>('[role="tablist"]');
    const activeTab = root?.querySelector<HTMLElement>('button[aria-selected="true"]');
    const rootRect = root?.getBoundingClientRect();
    if (!root || !activeTab || !rootRect?.width) {
      if (this.indicatorStyle !== 'opacity: 0;') this.indicatorStyle = 'opacity: 0;';
      return;
    }

    const activeRect = activeTab.getBoundingClientRect();
    const offset = activeRect.left - rootRect.left - root.clientLeft;
    const line = this.variant === 'line';
    // Scale down from the full strip. Scaling up a 1px line magnifies device-pixel rounding.
    const width = line ? '100%' : `${activeRect.width}px`;
    const x = line ? `${(offset / rootRect.width) * 100}%` : `${offset}px`;
    const scale = line ? activeRect.width / rootRect.width : 1;
    const nextStyle = `opacity: 1; width: ${width}; transform: translate3d(${x}, 0, 0) scaleX(${scale});`;
    // A new element prevents mixing the old scale with the new intrinsic width.
    this.indicatorVariant = this.variant;
    if (this.indicatorStyle !== nextStyle) this.indicatorStyle = nextStyle;
  };

  private updateScrollPosition = (): void => {
    const { viewport, tabList } = this;
    if (!viewport || !tabList) return;
    // Measure against the full strip so arrows disappear as soon as the tabs fit.
    const overflow = tabList.scrollWidth - this.host.clientWidth;
    const remaining = viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft;
    this.scrollPosition =
      overflow <= 1
        ? 'none'
        : viewport.scrollLeft <= 1
          ? 'start'
          : remaining <= 1
            ? 'end'
            : 'middle';
  };

  private scrollTabs(direction: -1 | 1): void {
    const { viewport } = this;
    viewport?.scrollBy({ left: direction * Math.max(viewport.clientWidth * 0.75, 64) });
  }

  private revealSelectedTab(): void {
    const { viewport, tabList } = this;
    if (this.variant !== 'scrollable' || !viewport || !tabList) {
      this.revealedValue = undefined;
      return;
    }
    if (this.scrollPosition !== 'none' && !viewport.previousElementSibling) return;
    const active = tabList.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!active || this.revealedValue === this.value) return;
    this.revealedValue = this.value;
    const tab = active.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    const offset =
      tab.left < view.left ? tab.left - view.left : Math.max(0, tab.right - view.right);
    if (offset) viewport.scrollBy({ left: offset, behavior: 'instant' });
  }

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
      [this.items.indexOf(next)]?.focus({ preventScroll: this.variant === 'scrollable' });
  };

  render() {
    const tabStop =
      this.items.find((item) => item.value === this.value && !item.disabled) ??
      this.items.find((item) => !item.disabled);
    const scrollable = this.variant === 'scrollable';
    const overflowing = this.scrollPosition !== 'none';
    const tabs = (
      <div
        part="base"
        role="tablist"
        aria-label={this.ariaLabel || undefined}
        ref={(el) => {
          this.tabList = el;
        }}
      >
        {this.items.map((item) => (
          <button
            key={item.value}
            part={item.value === this.value ? 'tab selected-tab' : 'tab'}
            aria-selected={String(item.value === this.value)}
            data-value={item.value}
            disabled={item.disabled}
            title={scrollable ? item.label : undefined}
            tabIndex={item === tabStop ? 0 : -1}
            role="tab"
            type="button"
            onClick={() => this.select(item)}
          >
            {scrollable ? <span class="tab-label">{item.label}</span> : item.label}
          </button>
        ))}
        {!scrollable && (
          <span
            key={this.indicatorVariant}
            part="indicator"
            class="indicator"
            style={{ cssText: this.indicatorStyle }}
          />
        )}
      </div>
    );
    return (
      <Host>
        {scrollable ? (
          <div class="scroll-strip">
            {overflowing && this.renderScrollButton(-1, this.scrollPosition === 'start')}
            <div
              part="viewport"
              class="viewport"
              ref={(el) => {
                this.viewport = el;
              }}
              onScroll={this.updateScrollPosition}
            >
              {tabs}
            </div>
            {overflowing && this.renderScrollButton(1, this.scrollPosition === 'end')}
          </div>
        ) : (
          tabs
        )}
      </Host>
    );
  }

  private renderScrollButton(direction: -1 | 1, disabled: boolean) {
    const label = direction === -1 ? '向左滚动标签' : '向右滚动标签';
    return (
      <button
        part="scroll-button"
        class="scroll-button"
        type="button"
        disabled={disabled}
        aria-label={label}
        title={label}
        onClick={() => this.scrollTabs(direction)}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d={direction === -1 ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'} />
        </svg>
      </button>
    );
  }
}
