import {
  Component,
  Element,
  Event,
  h,
  Host,
  Method,
  Prop,
  State,
  Watch,
  type EventEmitter,
} from '@stencil/core';

import { OverlayPortal } from '../../utils/overlay-controller';
import { reduced } from '../../utils/motion';
import { isEventOutside } from '../../utils/outside-click';

export interface GtSelectOption {
  label: string;
  value: string | number;
  disabled?: boolean;
}

export interface GtSelectChangeDetail {
  value: string | number;
}

@Component({ tag: 'gt-select', shadow: true, styleUrl: 'gt-select.css' })
export class GtSelect {
  @Prop({ mutable: true, reflect: true }) value: string | number = '';
  @Prop() options: GtSelectOption[] = [];
  @Prop({ reflect: true }) disabled = false;
  @Prop({ reflect: true }) size: 'sm' | 'md' | 'lg' = 'md';
  @Prop() placeholder = '请选择…';
  @Prop({ attribute: 'aria-label' }) ariaLabel = '';
  @Prop({ reflect: true }) animation: 'fade' | 'slide' | 'scale' | 'slideScale' = 'slideScale';
  @Prop({ attribute: 'close-on-outside' }) closeOnOutside = true;
  @Element() host!: HTMLElement;

  @Event({ eventName: 'gt-change', bubbles: true, composed: true })
  change!: EventEmitter<GtSelectChangeDetail>;
  @Event({ eventName: 'gt-focus', bubbles: true, composed: true }) focusEvent!: EventEmitter<void>;
  @Event({ eventName: 'gt-blur', bubbles: true, composed: true }) blurEvent!: EventEmitter<void>;

  @State() private isOpen = false;
  @State() private highlightedIndex = -1;
  @State() private hasPrefix = false;
  @State() private hasSuffix = false;

  private portal?: OverlayPortal;
  private triggerElement?: HTMLButtonElement;
  private boundTriggerElement?: HTMLButtonElement;
  private prefixSlot?: HTMLSlotElement;
  private suffixSlot?: HTMLSlotElement;
  private movedOptionNodes = new Map<number, { node: HTMLElement; slot: string }>();
  private globalListenersBound = false;
  private scrollbar?: HTMLElement;
  private closingPanel?: HTMLElement;
  private closeTimer?: number;
  private repositionFrame?: number;
  private restoreFocusOnClose = true;

  connectedCallback(): void {
    this.bindGlobalListeners();
  }

  componentDidLoad(): void {
    this.syncSlots();
    this.bindTriggerKeydown();
    this.bindGlobalListeners();
  }

  disconnectedCallback(): void {
    this.boundTriggerElement?.removeEventListener('keydown', this.handleTriggerKeydown);
    this.unbindGlobalListeners();
    this.isOpen = false;
    this.restoreFocusOnClose = false;
    if (this.repositionFrame !== undefined) cancelAnimationFrame(this.repositionFrame);
    this.finishClose();
  }

  private bindGlobalListeners(): void {
    if (this.globalListenersBound) return;
    document.addEventListener('mousedown', this.handleOutside, true);
    document.addEventListener('pointerdown', this.handleOutside, true);
    document.addEventListener('gt-scroll', this.handleCustomScroll, true);
    window.addEventListener('resize', this.repositionPortal);
    window.addEventListener('scroll', this.repositionPortal, true);
    this.globalListenersBound = true;
  }

  private unbindGlobalListeners(): void {
    if (!this.globalListenersBound) return;
    document.removeEventListener('mousedown', this.handleOutside, true);
    document.removeEventListener('pointerdown', this.handleOutside, true);
    document.removeEventListener('gt-scroll', this.handleCustomScroll, true);
    window.removeEventListener('resize', this.repositionPortal);
    window.removeEventListener('scroll', this.repositionPortal, true);
    this.globalListenersBound = false;
  }

  componentDidRender(): void {
    this.bindTriggerKeydown();
  }

  private bindTriggerKeydown(): void {
    if (this.boundTriggerElement === this.triggerElement) return;
    this.boundTriggerElement?.removeEventListener('keydown', this.handleTriggerKeydown);
    this.triggerElement?.addEventListener('keydown', this.handleTriggerKeydown);
    this.boundTriggerElement = this.triggerElement;
  }

  @Watch('options')
  optionsChanged(): void {
    if (this.isOpen) {
      this.renderOptions();
      this.repositionPortal();
      this.scheduleReposition();
    }
  }

  @Watch('disabled')
  disabledChanged(): void {
    if (this.disabled) this.close(false);
  }

  @Method()
  async closeOptions(): Promise<void> {
    this.close(false);
  }

  private syncSlots = (): void => {
    this.hasPrefix = this.slotHasContent(this.prefixSlot);
    this.hasSuffix = this.slotHasContent(this.suffixSlot);
  };

  private slotHasContent(slot?: HTMLSlotElement): boolean {
    return Boolean(
      slot
        ?.assignedNodes({ flatten: true })
        .some((node) => node.nodeType !== 3 || Boolean(node.textContent?.trim()))
    );
  }

  private selectedIndex(): number {
    return this.options.findIndex((option) => String(option.value) === String(this.value));
  }

  private selectedLabel(): string {
    return this.options.find((option) => String(option.value) === String(this.value))?.label ?? '';
  }

  private open(): void {
    if (this.disabled || this.isOpen) return;
    if (this.portal) {
      this.cancelClose();
      this.portal.element.removeAttribute('data-state');
      this.isOpen = true;
      this.highlightedIndex = this.selectedIndex();
      this.renderOptions();
      this.repositionPortal();
      this.scheduleReposition();
      this.focusEvent.emit();
      return;
    }
    this.isOpen = true;
    this.highlightedIndex = this.selectedIndex();
    const content = document.createDocumentFragment();
    this.portal = new OverlayPortal('select', content, this.host);
    this.portal.element.id = `${this.host.id || 'gt-select'}-listbox`;
    this.portal.element.dataset.animation = this.animation;
    this.portal.element.addEventListener('gt-overlay-reposition', this.repositionPortal);
    this.portal.element.addEventListener('animationend', this.repositionAfterEntrance);
    this.scrollbar = this.createScrollbar();
    this.renderOptions();
    this.repositionPortal();
    this.scheduleReposition();
    this.focusEvent.emit();
  }

  private close(restoreFocus = true): void {
    if (!this.isOpen && (!this.portal || this.portal.element.dataset.state === 'closing')) return;
    this.isOpen = false;
    this.highlightedIndex = -1;
    this.restoreFocusOnClose = restoreFocus;
    this.blurEvent.emit();
    this.beginClose();
  }

  private toggle = (): void => {
    if (this.isOpen) this.close();
    else this.open();
  };

  private handleTriggerKeydown = (event: KeyboardEvent): void => {
    if (!this.isOpen) {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
        event.preventDefault();
        this.open();
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.moveHighlight(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.moveHighlight(-1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const option = this.options[this.highlightedIndex];
      if (option) this.selectOption(option);
    }
  };

  private moveHighlight(direction: 1 | -1): void {
    if (!this.options.length) return;
    let index = this.highlightedIndex;
    for (let count = 0; count < this.options.length; count += 1) {
      index = (index + direction + this.options.length) % this.options.length;
      if (!this.options[index].disabled) {
        this.highlightedIndex = index;
        this.scrollHighlightedIntoView();
        return;
      }
    }
  }

  private selectOption(option: GtSelectOption): void {
    if (option.disabled) return;
    this.value = option.value;
    this.change.emit({ value: option.value });
    this.close();
  }

  private handleOutside = (event: Event): void => {
    if ((!this.isOpen && !this.portal) || !this.closeOnOutside) return;
    const panel = this.portal?.element.querySelector<HTMLElement>('[part="panel"]');
    if (!isEventOutside(event, [this.host, panel])) return;
    this.close(false);
  };

  private handleCustomScroll = (): void => {
    if (!this.isOpen) return;
    this.repositionPortal();
    this.scheduleReposition();
  };

  private renderOptions(): void {
    const body = this.portal?.element.querySelector<HTMLElement>('[part="body"]');
    if (!body) return;
    const content = this.scrollbar ?? body;
    const list = document.createElement('div');
    list.dataset.selectOptions = '';
    list.setAttribute('role', 'listbox');
    this.options.forEach((option, index) => {
      const selected = String(option.value) === String(this.value);
      const item = document.createElement('div');
      item.dataset.value = String(option.value);
      item.dataset.index = String(index);
      item.setAttribute('part', 'option');
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(selected));
      item.setAttribute('aria-disabled', String(Boolean(option.disabled)));
      if (selected) item.dataset.selected = '';
      if (option.disabled) item.dataset.disabled = '';
      if (index === this.highlightedIndex) item.dataset.highlighted = '';
      item.addEventListener('click', () => this.selectOption(option));
      item.addEventListener('mouseenter', () => {
        if (!option.disabled) this.highlightedIndex = index;
        this.updateHighlightedOptions();
      });

      const custom = this.optionNode(index);
      if (custom) {
        item.append(custom.node);
      } else {
        const check = document.createElement('span');
        check.setAttribute('part', 'check');
        if (selected) {
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('viewBox', '0 0 16 16');
          svg.setAttribute('fill', 'none');
          svg.setAttribute('aria-hidden', 'true');
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', 'M3.5 8.5L6.5 11.5L12.5 4.5');
          path.setAttribute('stroke', 'currentColor');
          path.setAttribute('stroke-width', '2');
          path.setAttribute('stroke-linecap', 'round');
          path.setAttribute('stroke-linejoin', 'round');
          svg.append(path);
          check.append(svg);
        }
        const label = document.createElement('span');
        label.setAttribute('part', 'option-label');
        label.textContent = option.label;
        item.append(check, label);
      }
      list.append(item);
    });
    while (content.firstChild) {
      content.removeChild(content.firstChild);
    }
    content.append(list);
  }

  private scheduleReposition(): void {
    if (this.repositionFrame !== undefined) cancelAnimationFrame(this.repositionFrame);
    this.repositionFrame = requestAnimationFrame(() => {
      this.repositionFrame = undefined;
      if (this.isOpen) this.repositionPortal();
    });
  }

  private createScrollbar(): HTMLElement | undefined {
    const body = this.portal?.element.querySelector<HTMLElement>('[part="body"]');
    if (!body) return undefined;

    const scrollbar = document.createElement('gt-scrollbar') as HTMLElement & {
      x: boolean;
      y: boolean;
      showOnHover: boolean;
      alwaysVisible: boolean;
      size: number;
      smoothWheel: boolean;
    };
    scrollbar.x = false;
    scrollbar.y = true;
    scrollbar.showOnHover = false;
    scrollbar.alwaysVisible = false;
    scrollbar.size = 6;
    scrollbar.smoothWheel = true;
    scrollbar.style.display = 'block';
    scrollbar.style.flex = '1 1 0';
    scrollbar.style.minHeight = '0';
    scrollbar.style.height = '100%';
    body.append(scrollbar);
    return scrollbar;
  }

  private beginClose(): void {
    if (!this.portal || this.portal.element.dataset.state === 'closing') return;
    if (reduced(this.host)) {
      this.finishClose();
      return;
    }

    this.portal.element.dataset.state = 'closing';
    this.closingPanel =
      this.portal.element.querySelector<HTMLElement>('[part="panel"]') ?? undefined;
    this.closingPanel?.addEventListener('animationend', this.handleExitEnd);
    this.closeTimer = window.setTimeout(() => this.finishClose(), 260);
  }

  private handleExitEnd = (event: Event): void => {
    if (event.target === this.closingPanel) this.finishClose();
  };

  private repositionAfterEntrance = (event: Event): void => {
    if (this.isOpen && event.target === this.portal?.element.querySelector('[part="panel"]'))
      this.repositionPortal();
  };

  private cancelClose(): void {
    if (this.closeTimer !== undefined) window.clearTimeout(this.closeTimer);
    this.closeTimer = undefined;
    this.closingPanel?.removeEventListener('animationend', this.handleExitEnd);
    this.closingPanel = undefined;
  }

  private finishClose(): void {
    if (this.isOpen || !this.portal) return;
    this.cancelClose();
    this.portal.destroy();
    this.portal = undefined;
    this.scrollbar = undefined;
    this.restoreOptionNodes();
    if (this.restoreFocusOnClose) this.triggerElement?.focus();
  }

  private optionNode(index: number): { node: HTMLElement; slot: string } | undefined {
    const slot = `option-${index}`;
    const existing = this.movedOptionNodes.get(index);
    if (existing?.node.parentNode && existing.node.getAttribute('slot') === slot) return existing;
    if (existing) this.movedOptionNodes.delete(index);
    const node = Array.from(this.host.children).find(
      (child) => child.getAttribute('slot') === slot
    );
    if (!(node instanceof HTMLElement)) return undefined;
    const entry = { node, slot };
    this.movedOptionNodes.set(index, entry);
    return entry;
  }

  private restoreOptionNodes(): void {
    for (const { node, slot } of this.movedOptionNodes.values()) {
      if (!node.parentNode) continue;
      node.setAttribute('slot', slot);
      this.host.append(node);
    }
    this.movedOptionNodes.clear();
  }

  private updateHighlightedOptions(): void {
    this.portal?.element
      .querySelectorAll<HTMLElement>('[data-select-options] [part="option"]')
      .forEach((item) => {
        if (Number(item.dataset.index) === this.highlightedIndex)
          item.setAttribute('data-highlighted', '');
        else item.removeAttribute('data-highlighted');
      });
  }

  private scrollHighlightedIntoView(): void {
    const item = this.portal?.element.querySelector<HTMLElement>(
      `[data-select-options] [data-index="${this.highlightedIndex}"]`
    );
    if (item && typeof item.scrollIntoView === 'function')
      item.scrollIntoView({ block: 'nearest' });
    this.updateHighlightedOptions();
  }

  private repositionPortal = (): void => {
    const panel = this.portal?.element.querySelector<HTMLElement>('[part="panel"]');
    if (!panel || !this.triggerElement) return;
    const anchor = this.triggerElement.getBoundingClientRect();
    const availableBelow = Math.max(0, window.innerHeight - anchor.bottom - 16);
    const availableAbove = Math.max(0, anchor.top - 16);
    const optionList = panel.querySelector<HTMLElement>('[data-select-options]');
    const body = panel.querySelector<HTMLElement>('[part="body"]');
    const bodyStyles = body ? getComputedStyle(body) : undefined;
    const panelStyles = getComputedStyle(panel);
    const pixels = (value?: string): number => {
      const parsed = Number.parseFloat(value ?? '');
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const verticalPadding = bodyStyles
      ? pixels(bodyStyles.paddingTop) + pixels(bodyStyles.paddingBottom)
      : 0;
    const verticalBorder =
      pixels(panelStyles.borderTopWidth) + pixels(panelStyles.borderBottomWidth);
    // The panel's previous height may be clipped or mid-animation. Always
    // choose a side using the list's intrinsic height before limiting it.
    const naturalPanelHeight = optionList?.scrollHeight
      ? optionList.scrollHeight + verticalPadding + verticalBorder
      : 46;
    const openUpward =
      availableBelow < Math.min(naturalPanelHeight, 280) && availableAbove > availableBelow;
    const availableSpace = openUpward ? availableAbove : availableBelow;
    const maxPanelHeight = Math.max(46, Math.min(280, availableSpace));
    panel.dataset.placement = openUpward ? 'top' : 'bottom';
    panel.style.position = 'fixed';
    panel.style.minWidth = `${Math.min(anchor.width, Math.max(0, window.innerWidth - 16))}px`;
    panel.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = openUpward
      ? `${Math.max(8, anchor.top - Math.min(naturalPanelHeight, maxPanelHeight) - 6)}px`
      : `${anchor.bottom + 6}px`;
    panel.style.height = `${Math.min(maxPanelHeight, Math.max(46, naturalPanelHeight))}px`;
    panel.style.maxHeight = `${maxPanelHeight}px`;
  };

  render() {
    const selectedLabel = this.selectedLabel();
    return (
      <Host>
        <div part="base" class="shell">
          <button
            ref={(element) => {
              this.triggerElement = element;
            }}
            part="trigger"
            type="button"
            disabled={this.disabled}
            aria-label={this.ariaLabel || undefined}
            aria-haspopup="listbox"
            aria-expanded={String(this.isOpen)}
            aria-controls={this.isOpen ? `${this.host.id || 'gt-select'}-listbox` : undefined}
            onClick={this.toggle}
          >
            <span part="prefix" hidden={!this.hasPrefix}>
              <slot
                name="prefix"
                ref={(element) => {
                  this.prefixSlot = element;
                }}
                onSlotchange={this.syncSlots}
              />
            </span>
            <span part="label" data-placeholder={!selectedLabel ? '' : undefined}>
              {selectedLabel || this.placeholder}
            </span>
            <span part="suffix" hidden={!this.hasSuffix}>
              <slot
                name="suffix"
                ref={(element) => {
                  this.suffixSlot = element;
                }}
                onSlotchange={this.syncSlots}
              />
            </span>
            <span part="arrow" aria-hidden="true" />
          </button>
        </div>
      </Host>
    );
  }
}
