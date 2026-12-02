import { Component, Element, h, Host, Listen, Prop, Watch } from '@stencil/core';

import { OverlayPortal, type OverlayPlacement } from '../../utils/overlay-controller';

let nextTooltipId = 0;
const GAP = 8;
const VIEWPORT_PADDING = 8;

@Component({ tag: 'gt-tooltip', shadow: true, styleUrl: 'gt-tooltip.css' })
export class GtTooltip {
  @Prop({ mutable: true, reflect: true }) open = false;
  @Prop() content = '';
  @Prop({ reflect: true }) placement: OverlayPlacement = 'top';
  @Prop() delay = 300;
  @Prop({ reflect: true }) disabled = false;
  @Prop() anchor?: HTMLElement;
  @Element() host!: HTMLElement;

  private portal?: OverlayPortal;
  private portalAnchor?: HTMLElement;
  private showTimer?: number;
  private describedAnchor?: HTMLElement;
  private readonly tooltipId = `gt-tooltip-${++nextTooltipId}`;

  componentDidLoad(): void {
    this.syncPortal();
  }

  disconnectedCallback(): void {
    this.close();
  }

  @Watch('open')
  @Watch('content')
  @Watch('disabled')
  @Watch('placement')
  @Watch('anchor')
  syncPortal(): void {
    if (!this.open || this.disabled || !this.content) {
      window.clearTimeout(this.showTimer);
      this.showTimer = undefined;
      this.removePortal();
      return;
    }
    const anchor = this.anchor ?? this.host;
    if (this.portal && this.portalAnchor !== anchor) this.removePortal();
    if (!this.portal) {
      this.portalAnchor = anchor;
      this.portal = new OverlayPortal('tooltip', this.content, anchor);
      this.portal.element.addEventListener('gt-overlay-reposition', () => this.positionPortal());
      const panel = this.portal.element.querySelector<HTMLElement>('[part="panel"]');
      if (panel) panel.id = this.tooltipId;
    }
    const body = this.portal.element.querySelector('[part="body"]');
    if (body) body.textContent = this.content;
    this.syncDescription();
    this.positionPortal();
  }

  @Listen('mouseenter')
  @Listen('focusin')
  scheduleOpen(): void {
    if (this.disabled || !this.content) return;
    window.clearTimeout(this.showTimer);
    this.showTimer = window.setTimeout(
      () => {
        this.open = true;
      },
      Number(this.delay) || 0
    );
  }

  @Listen('mouseleave')
  close(): void {
    window.clearTimeout(this.showTimer);
    this.showTimer = undefined;
    this.open = false;
    this.removePortal();
  }

  @Listen('focusout')
  handleFocusOut(event: FocusEvent): void {
    if (event.relatedTarget instanceof Node && this.host.contains(event.relatedTarget)) return;
    this.close();
  }

  @Listen('keydown', { target: 'document' })
  handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') this.close();
  }

  @Listen('pointerdown', { target: 'document', capture: true })
  handlePointerDown(): void {
    this.close();
  }

  private positionPortal(): void {
    const panel = this.portal?.element.querySelector<HTMLElement>('.panel');
    if (!panel) return;
    const anchor = (this.anchor ?? this.host).getBoundingClientRect();
    panel.style.maxWidth = `${Math.max(0, Math.min(520, window.innerWidth - VIEWPORT_PADDING * 2))}px`;
    const { width, height } = panel.getBoundingClientRect();
    const positions = {
      top: { x: anchor.left + (anchor.width - width) / 2, y: anchor.top - height - GAP },
      bottom: { x: anchor.left + (anchor.width - width) / 2, y: anchor.bottom + GAP },
      left: { x: anchor.left - width - GAP, y: anchor.top + (anchor.height - height) / 2 },
      right: { x: anchor.right + GAP, y: anchor.top + (anchor.height - height) / 2 },
    };
    const opposite: Record<OverlayPlacement, OverlayPlacement> = {
      top: 'bottom',
      bottom: 'top',
      left: 'right',
      right: 'left',
    };
    const order = [
      this.placement,
      opposite[this.placement],
      ...(['top', 'bottom', 'right', 'left'] as const),
    ].filter((value, index, values) => values.indexOf(value) === index);
    const visibleArea = (placement: OverlayPlacement): number => {
      const { x, y } = positions[placement];
      return (
        Math.max(
          0,
          Math.min(x + width, window.innerWidth - VIEWPORT_PADDING) - Math.max(x, VIEWPORT_PADDING)
        ) *
        Math.max(
          0,
          Math.min(y + height, window.innerHeight - VIEWPORT_PADDING) -
            Math.max(y, VIEWPORT_PADDING)
        )
      );
    };
    const placement =
      order.find((value) => {
        const { x, y } = positions[value];
        return (
          x >= VIEWPORT_PADDING &&
          y >= VIEWPORT_PADDING &&
          x + width <= window.innerWidth - VIEWPORT_PADDING &&
          y + height <= window.innerHeight - VIEWPORT_PADDING
        );
      }) ?? order.reduce((best, value) => (visibleArea(value) > visibleArea(best) ? value : best));
    const clamp = (value: number, limit: number): number =>
      Math.max(VIEWPORT_PADDING, Math.min(value, limit - VIEWPORT_PADDING));
    panel.dataset.placement = placement;
    this.portal!.element.style.left = `${clamp(positions[placement].x, window.innerWidth - width)}px`;
    this.portal!.element.style.top = `${clamp(positions[placement].y, window.innerHeight - height)}px`;
  }

  private syncDescription(): void {
    const anchor =
      this.anchor ??
      this.host.querySelector<HTMLElement>('button, a, input, [tabindex]') ??
      this.host;
    if (this.describedAnchor !== anchor) this.removeDescription();
    const ids = new Set(
      (anchor.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    );
    ids.add(this.tooltipId);
    anchor.setAttribute('aria-describedby', [...ids].join(' '));
    this.describedAnchor = anchor;
  }

  private removeDescription(): void {
    const anchor = this.describedAnchor;
    if (!anchor) return;
    const ids = (anchor.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((id) => id && id !== this.tooltipId);
    if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' '));
    else anchor.removeAttribute('aria-describedby');
    this.describedAnchor = undefined;
  }

  private removePortal(): void {
    this.removeDescription();
    this.portal?.destroy();
    this.portal = undefined;
    this.portalAnchor = undefined;
  }

  render() {
    return (
      <Host>
        <span part="base">
          <slot />
        </span>
      </Host>
    );
  }
}
