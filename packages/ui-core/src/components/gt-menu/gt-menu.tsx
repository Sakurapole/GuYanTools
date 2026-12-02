import {
  Component,
  Element as StencilElement,
  Event,
  h,
  Host,
  Prop,
  Watch,
  type EventEmitter,
} from '@stencil/core';

import { computeMenuPosition, OverlayPortal } from '../../utils/overlay-controller';
import { isEventOutside } from '../../utils/outside-click';

export type GtMenuCloseReason = 'outside' | 'escape' | 'programmatic';
export interface GtMenuCloseDetail {
  reason: GtMenuCloseReason;
}

@Component({ tag: 'gt-menu', shadow: true, styleUrl: 'gt-menu.css' })
export class GtMenu {
  @Prop({ mutable: true, reflect: true }) visible = false;
  @Prop() x = 0;
  @Prop() y = 0;
  @Prop({ attribute: 'close-on-click-outside' }) closeOnClickOutside = true;
  @Prop({ attribute: 'outside-ignore-selector' }) outsideIgnoreSelector: string | string[] = '';
  @Prop() maxHeight = '';
  @StencilElement() host!: HTMLElement;

  @Event({ eventName: 'gt-close', bubbles: true, composed: true })
  close!: EventEmitter<GtMenuCloseDetail>;

  private portal?: OverlayPortal;
  private contentNodes: Node[] = [];
  private panelResizeObserver?: ResizeObserver;
  private readonly boundReposition = (): void => {
    this.reposition();
  };

  componentDidLoad(): void {
    this.syncPortal();
    document.addEventListener('mousedown', this.handleOutside, true);
    document.addEventListener('pointerdown', this.handleOutside, true);
    document.addEventListener('keydown', this.handleKeydown, true);
  }

  disconnectedCallback(): void {
    document.removeEventListener('mousedown', this.handleOutside, true);
    document.removeEventListener('pointerdown', this.handleOutside, true);
    document.removeEventListener('keydown', this.handleKeydown, true);
    this.removePortal();
  }

  @Watch('visible')
  syncPortal(): void {
    if (!this.host.isConnected) return;
    if (!this.visible) {
      this.removePortal();
      return;
    }
    if (this.portal) {
      this.reposition();
      return;
    }

    this.contentNodes = Array.from(this.host.childNodes);
    const content = document.createDocumentFragment();
    content.append(...this.contentNodes);
    this.portal = new OverlayPortal('popup', content, this.host, undefined, { overlay: false });
    this.portal.element.dataset.gtOverlay = 'menu';
    this.portal.element.dataset.variant = 'menu';
    this.portal.element.addEventListener('gt-overlay-reposition', this.boundReposition);
    const panel = this.panel();
    panel?.setAttribute('role', 'menu');
    panel?.setAttribute('aria-label', this.host.getAttribute('aria-label') || '菜单');
    if (panel && typeof ResizeObserver !== 'undefined') {
      this.panelResizeObserver = new ResizeObserver(this.boundReposition);
      this.panelResizeObserver.observe(panel);
    }
    this.reposition();
  }

  @Watch('x')
  @Watch('y')
  @Watch('maxHeight')
  reposition(): void {
    const panel = this.panel();
    if (!panel) return;
    panel.style.maxWidth = `${Math.max(0, window.innerWidth - 20)}px`;
    panel.style.maxHeight = this.maxHeight || `${Math.max(0, window.innerHeight - 20)}px`;
    panel.style.overflow = 'auto';
    const rect = panel.getBoundingClientRect();
    const position = computeMenuPosition(
      { left: this.x, right: this.x, top: this.y, bottom: this.y },
      {
        width: rect.width || panel.offsetWidth || 220,
        height: rect.height || panel.offsetHeight || 180,
      },
      { width: window.innerWidth, height: window.innerHeight }
    );
    panel.style.position = 'fixed';
    panel.style.margin = '0';
    panel.style.left = `${position.x}px`;
    panel.style.top = `${position.y}px`;
    panel.dataset.placement = `${position.vertical}-${position.horizontal}`;
  }

  private panel(): HTMLElement | undefined {
    return this.portal?.element.querySelector<HTMLElement>('[part="panel"]') ?? undefined;
  }

  private removePortal(): void {
    if (!this.portal) return;
    this.panelResizeObserver?.disconnect();
    this.panelResizeObserver = undefined;
    this.portal.element.removeEventListener('gt-overlay-reposition', this.boundReposition);
    this.portal.destroy();
    this.portal = undefined;
    this.host.append(...this.contentNodes);
    this.contentNodes = [];
  }

  private closeMenu(reason: GtMenuCloseReason): void {
    if (!this.visible) return;
    this.visible = false;
    this.close.emit({ reason });
  }

  private handleKeydown = (event: KeyboardEvent): void => {
    if (this.visible && event.key === 'Escape') {
      event.preventDefault();
      this.closeMenu('escape');
    }
  };

  private handleOutside = (event: Event): void => {
    if (!this.visible || !this.closeOnClickOutside) return;
    const panel = this.panel();
    if (!isEventOutside(event, [this.host, panel])) return;
    const target = event.target as Node | null;
    const targetElement = target instanceof HTMLElement ? target : target?.parentElement;
    const selectors = Array.isArray(this.outsideIgnoreSelector)
      ? this.outsideIgnoreSelector
      : [this.outsideIgnoreSelector];
    if (targetElement && selectors.some((selector) => selector && targetElement.closest(selector)))
      return;
    this.closeMenu('outside');
  };

  render() {
    return (
      <Host hidden={!this.visible}>
        <slot />
      </Host>
    );
  }
}
