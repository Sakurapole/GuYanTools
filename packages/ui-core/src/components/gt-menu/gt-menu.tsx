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
import { getSubmenu, menuItemForEvent } from '../../utils/menu';
import { isEventOutside } from '../../utils/outside-click';
import { overlayScope } from '../../utils/overlay-scope';

export type GtMenuCloseReason = 'outside' | 'escape' | 'programmatic' | 'select';
export interface GtMenuCloseDetail {
  reason: GtMenuCloseReason;
}

interface MenuLevel {
  source: HTMLGtMenuElement;
  trigger?: HTMLGtMenuItemElement;
  portal: OverlayPortal;
  panel: HTMLElement;
  nodes: Node[];
}

@Component({ tag: 'gt-menu', shadow: true, styleUrl: 'gt-menu.css' })
export class GtMenu {
  @Prop({ mutable: true, reflect: true }) visible = false;
  @Prop() x = 0;
  @Prop() y = 0;
  @Prop({ attribute: 'close-on-click-outside' }) closeOnClickOutside = true;
  @Prop({ attribute: 'outside-ignore-selector' }) outsideIgnoreSelector: string | string[] = '';
  @Prop() maxHeight = '';
  @StencilElement() host!: HTMLGtMenuElement;

  @Event({ eventName: 'gt-close', bubbles: true, composed: true })
  close!: EventEmitter<GtMenuCloseDetail>;

  // 每层面板独立挂到 body，由根菜单统一处理外部点击和键盘事件。
  private levels: MenuLevel[] = [];
  private returnFocus?: HTMLElement;
  private panelResizeObserver?: ResizeObserver;
  private leaveTimer?: ReturnType<typeof setTimeout>;
  private readonly boundReposition = (): void => {
    this.reposition();
  };

  componentDidLoad(): void {
    this.syncPortal();
  }

  disconnectedCallback(): void {
    this.removeLevels(0);
  }

  @Watch('visible')
  syncPortal(): void {
    if (!this.host.isConnected || this.host.slot === 'submenu') return;
    if (!this.visible) {
      this.removeLevels(0);
      return;
    }
    if (!this.levels.length) {
      let focused = document.activeElement;
      while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
      this.returnFocus = focused instanceof HTMLElement ? focused : undefined;
      if (typeof ResizeObserver !== 'undefined') {
        this.panelResizeObserver = new ResizeObserver(this.boundReposition);
      }
      this.addLevel(this.host);
      if (overlayScope(this.host)) {
        queueMicrotask(() => {
          if (this.levels[0]?.portal.interactive) this.focusItem(this.items(0)[0]);
        });
      }
      document.addEventListener('mousedown', this.handleOutside, true);
      document.addEventListener('pointerdown', this.handleOutside, true);
      document.addEventListener('keydown', this.handleKeydown, true);
    }
    this.reposition();
  }

  private addLevel(source: HTMLGtMenuElement, trigger?: HTMLGtMenuItemElement): void {
    const nodes = Array.from(source.childNodes);
    const content = document.createDocumentFragment();
    content.append(...nodes);
    const portal = new OverlayPortal('popup', content, source, undefined, { overlay: false });
    portal.element.dataset.gtOverlay = 'menu';
    portal.element.dataset.variant = 'menu';
    if (!trigger) portal.element.addEventListener('gt-overlay-reposition', this.boundReposition);
    const panel = portal.element.querySelector<HTMLElement>('[part="panel"]')!;
    panel.setAttribute('role', 'menu');
    panel.setAttribute(
      'aria-label',
      source.getAttribute('aria-label') || trigger?.textContent?.trim() || '菜单'
    );
    panel.addEventListener('mouseover', this.handleItem);
    panel.addEventListener('click', this.handleItem);
    panel.addEventListener('mouseenter', this.cancelLeave);
    panel.addEventListener('mouseleave', this.scheduleLeave);
    panel.addEventListener('animationend', this.boundReposition, { once: true });
    this.panelResizeObserver?.observe(panel);
    this.levels.push({ source, trigger, portal, panel, nodes });
  }

  private removeLevels(from: number): void {
    this.cancelLeave();
    for (const { source, trigger, portal, panel, nodes } of this.levels.splice(from).reverse()) {
      this.panelResizeObserver?.unobserve?.(panel);
      trigger?.dispatchEvent(new CustomEvent('gt-submenu-placement', { detail: null }));
      panel.removeEventListener('mouseover', this.handleItem);
      panel.removeEventListener('click', this.handleItem);
      panel.removeEventListener('mouseenter', this.cancelLeave);
      panel.removeEventListener('mouseleave', this.scheduleLeave);
      panel.removeEventListener('animationend', this.boundReposition);
      portal.element.removeEventListener('gt-overlay-reposition', this.boundReposition);
      if (!portal.destroy()) source.append(...nodes);
    }
    if (from === 0) {
      this.returnFocus = undefined;
      this.panelResizeObserver?.disconnect();
      this.panelResizeObserver = undefined;
      document.removeEventListener('mousedown', this.handleOutside, true);
      document.removeEventListener('pointerdown', this.handleOutside, true);
      document.removeEventListener('keydown', this.handleKeydown, true);
    }
  }

  @Watch('x')
  @Watch('y')
  @Watch('maxHeight')
  reposition(): void {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    let horizontal: 'left' | 'right' = 'right';
    for (const [index, { source, panel, trigger }] of this.levels.entries()) {
      let anchor = { left: this.x, right: this.x, top: this.y, bottom: this.y };
      if (trigger) {
        const parent = this.levels[index - 1].panel.getBoundingClientRect();
        const row = trigger.getBoundingClientRect();
        if (
          !trigger.isConnected ||
          trigger.disabled ||
          (row.height && (row.bottom <= parent.top || row.top >= parent.bottom))
        ) {
          this.removeLevels(index);
          return;
        }
        // 对齐菜单行，扣除子面板自身的边框和内边距。
        const body = panel.querySelector<HTMLElement>('[part="body"]')!;
        const inset = panel.clientTop + body.offsetTop;
        anchor = {
          left: parent.left,
          right: parent.right,
          top: row.top - inset,
          bottom: row.bottom + inset,
        };
      }
      panel.style.maxWidth = `${Math.max(0, viewport.width - 20)}px`;
      panel.style.maxHeight = source.maxHeight || `${Math.max(0, viewport.height - 20)}px`;
      panel.style.overflow = 'auto';
      const rect = panel.getBoundingClientRect();
      const position = computeMenuPosition(
        anchor,
        {
          width: rect.width || panel.offsetWidth || 220,
          height: rect.height || panel.offsetHeight || 180,
        },
        viewport,
        { alignToRow: Boolean(trigger), horizontal }
      );
      // 子菜单翻转后沿用该方向，避免下一层折回覆盖祖先面板。
      if (trigger) horizontal = position.horizontal;
      panel.style.position = 'fixed';
      panel.style.margin = '0';
      panel.style.left = `${position.x}px`;
      panel.style.top = `${position.y}px`;
      const placement = `${position.vertical}-${position.horizontal}`;
      if (panel.dataset.placement !== placement) {
        panel.dataset.placement = placement;
        trigger?.dispatchEvent(
          new CustomEvent('gt-submenu-placement', { detail: position.horizontal })
        );
      }
    }
  }

  private cancelLeave = (): void => {
    clearTimeout(this.leaveTimer);
    this.leaveTimer = undefined;
  };

  private scheduleLeave = (): void => {
    this.cancelLeave();
    if (this.levels.length > 1) this.leaveTimer = setTimeout(() => this.removeLevels(1), 180);
  };

  private openBranch(index: number, item: HTMLGtMenuItemElement, focus: boolean): void {
    this.cancelLeave();
    const submenu = item.disabled ? undefined : getSubmenu(item);
    if (this.levels[index + 1]?.source !== submenu) {
      this.removeLevels(index + 1);
      if (submenu) {
        this.addLevel(submenu, item);
        this.reposition();
      }
    } else if (this.levels.length > index + 2) {
      this.removeLevels(index + 2);
    }
    if (focus && submenu) this.focusItem(this.items(index + 1)[0]);
  }

  private handleItem = (event: MouseEvent): void => {
    const item = menuItemForEvent(event);
    const index = this.levels.findIndex(({ panel }) => panel === event.currentTarget);
    if (!item || index < 0) return;
    const click = event.type === 'click';
    if (
      click &&
      !item.disabled &&
      !getSubmenu(item) &&
      (index > 0 || this.levels[0].panel.querySelector('gt-menu[slot="submenu"]'))
    ) {
      this.closeMenu('select');
      return;
    }
    this.openBranch(index, item, click && event.detail === 0);
  };

  private items(index: number): HTMLGtMenuItemElement[] {
    const panel = this.levels[index]?.panel;
    if (!panel) return [];
    return Array.from(panel.querySelectorAll('gt-menu-item')).filter(
      (item) => !item.disabled && !item.hidden && !item.closest('gt-menu')
    );
  }

  private focusItem(item?: HTMLGtMenuItemElement): void {
    item?.shadowRoot?.querySelector('button')?.focus();
  }

  private closeMenu(reason: GtMenuCloseReason): void {
    if (!this.visible) return;
    const trigger = this.returnFocus;
    this.visible = false;
    if (reason === 'escape' && trigger?.isConnected) trigger.focus({ preventScroll: true });
    this.close.emit({ reason });
  }

  private handleKeydown = (event: KeyboardEvent): void => {
    const { key } = event;
    const last = this.levels.length - 1;
    if (last < 0 || !this.levels.some(({ portal }) => portal.acceptsKey(event))) return;
    if (key === 'Escape' || (key === 'ArrowLeft' && last > 0)) {
      event.preventDefault();
      const { trigger } = this.levels[last];
      if (!trigger) this.closeMenu('escape');
      else {
        this.removeLevels(last);
        this.focusItem(trigger);
      }
      return;
    }
    if (!['ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
    const item = menuItemForEvent(event);
    const index = item ? this.levels.findIndex(({ panel }) => panel.contains(item)) : 0;
    if (index < 0 || (!item && key !== 'ArrowDown')) return;
    if (key === 'ArrowRight' && item) {
      if (getSubmenu(item)) {
        event.preventDefault();
        this.openBranch(index, item, true);
      }
      return;
    }
    const items = this.items(index);
    if (!items.length) return;
    event.preventDefault();
    const current = item ? items.indexOf(item) : -1;
    const next =
      key === 'Home'
        ? 0
        : key === 'End'
          ? items.length - 1
          : current + (key === 'ArrowUp' ? -1 : 1);
    this.removeLevels(index + 1);
    this.focusItem(items[(next + items.length) % items.length]);
  };

  private handleOutside = (event: Event): void => {
    if (!this.visible || !this.levels[0]?.portal.interactive || !this.closeOnClickOutside) return;
    if (!isEventOutside(event, [this.host, ...this.levels.map(({ panel }) => panel)])) return;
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
