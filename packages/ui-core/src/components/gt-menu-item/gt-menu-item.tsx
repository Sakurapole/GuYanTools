import {
  Component,
  Element,
  Event,
  h,
  Host,
  Listen,
  Prop,
  State,
  type EventEmitter,
} from '@stencil/core';
import { getSubmenu } from '../../utils/menu';

export interface GtMenuItemClickDetail {
  disabled: boolean;
}

@Component({ tag: 'gt-menu-item', shadow: true, styleUrl: 'gt-menu-item.css' })
export class GtMenuItem {
  @Prop({ reflect: true }) danger = false;
  @Prop({ reflect: true }) disabled = false;
  @Element() host!: HTMLElement;
  @State() private hasSubmenu = false;
  @State() private submenuSide?: 'left' | 'right';

  @Event({ eventName: 'gt-click', bubbles: true, composed: true })
  clickEvent!: EventEmitter<GtMenuItemClickDetail>;

  componentWillLoad(): void {
    this.syncSubmenu();
  }

  private syncSubmenu = (): void => {
    this.hasSubmenu = Boolean(getSubmenu(this.host));
  };

  @Listen('gt-submenu-placement')
  onSubmenuPlacement(event: CustomEvent<'left' | 'right' | null>): void {
    this.submenuSide = event.detail ?? undefined;
  }

  private handleClick = (event: MouseEvent): void => {
    if (this.disabled) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!this.hasSubmenu) this.clickEvent.emit({ disabled: false });
  };

  render() {
    return (
      <Host role="none">
        <button
          part="base"
          type="button"
          role="menuitem"
          disabled={this.disabled}
          aria-disabled={String(this.disabled)}
          aria-haspopup={this.hasSubmenu ? 'menu' : undefined}
          aria-expanded={this.hasSubmenu ? String(Boolean(this.submenuSide)) : undefined}
          onClick={this.handleClick}
        >
          <span part="icon" hidden={!this.hasSlot('icon')}>
            <slot name="icon" />
          </span>
          <span part="label">
            <slot />
          </span>
          <span part="suffix" hidden={!this.hasSlot('suffix')}>
            <slot name="suffix" />
          </span>
          {this.hasSubmenu && (
            <svg part="arrow" data-side={this.submenuSide} viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M6 3.5 10.5 8 6 12.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          )}
        </button>
        <slot name="submenu" onSlotchange={this.syncSubmenu} />
      </Host>
    );
  }

  private hasSlot(name: string): boolean {
    return Array.from(this.host.children).some((child) => child.getAttribute('slot') === name);
  }
}
