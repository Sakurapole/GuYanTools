import { overlayScope, type OverlayContentTargets, type OverlayScope } from './overlay-scope';

export type OverlayPlacement = 'top' | 'right' | 'bottom' | 'left';
export type OverlayType = 'dialog' | 'drawer' | 'tooltip' | 'select' | 'popup';

const overlayVariableDefaults: Partial<Record<OverlayType, Record<string, string>>> = {
  dialog: {
    '--gt-dialog-width': '560px',
    '--gt-dialog-border-color': 'var(--ui-card-border, var(--gt-color-border))',
    '--gt-dialog-background': 'var(--ui-surface-dialog, var(--gt-color-surface))',
    '--gt-dialog-shadow': 'var(--ui-card-shadow, var(--gt-shadow-lg))',
    '--gt-dialog-radius': '8px',
    '--gt-dialog-header-background': 'transparent',
    '--gt-dialog-footer-background': 'transparent',
    '--gt-dialog-header-border': 'var(--ui-dialog-header-border, var(--gt-color-border))',
    '--gt-dialog-footer-border': 'var(--ui-dialog-footer-border, var(--gt-color-border))',
    '--gt-dialog-overlay': 'var(--ui-dialog-overlay, var(--gt-color-overlay))',
    '--gt-dialog-backdrop-filter': 'var(--ui-backdrop-blur-sm, none)',
    '--gt-overlay-z-index': 'var(--gt-z-overlay)',
  },
  drawer: {
    '--gt-dialog-border-color': 'var(--ui-card-border, var(--gt-color-border))',
    '--gt-dialog-background': 'var(--ui-surface-dialog, var(--gt-color-surface))',
    '--gt-dialog-shadow': 'var(--ui-card-shadow, var(--gt-shadow-lg))',
    '--gt-dialog-radius': 'var(--ui-radius-lg, var(--gt-radius-md))',
    '--gt-dialog-header-background': 'transparent',
    '--gt-dialog-footer-background': 'transparent',
    '--gt-dialog-header-border': 'var(--ui-dialog-header-border, var(--gt-color-border))',
    '--gt-dialog-footer-border': 'var(--ui-dialog-footer-border, var(--gt-color-border))',
    '--gt-dialog-overlay': 'var(--ui-dialog-overlay, var(--gt-color-overlay))',
    '--gt-dialog-backdrop-filter': 'var(--ui-backdrop-blur-sm, none)',
    '--gt-drawer-width': '400px',
    '--gt-overlay-z-index': 'var(--gt-z-overlay)',
  },
  tooltip: {
    '--gt-tooltip-background': 'var(--ui-tooltip-bg, rgba(22, 34, 45, 0.92))',
    '--gt-tooltip-color': 'var(--ui-text-inverse, #fff)',
    '--gt-tooltip-z-index': 'var(--gt-z-tooltip)',
  },
  select: {
    '--gt-select-z-index': 'var(--ui-z-critical, var(--gt-z-overlay))',
  },
};
export interface OverlayPortalOptions {
  target?: HTMLElement;
  overlay?: boolean;
}

export interface OverlayRect {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

export interface OverlaySize {
  height: number;
  width: number;
}

export interface MenuPosition {
  x: number;
  y: number;
  horizontal: 'left' | 'right';
  vertical: 'top' | 'bottom';
}

export function computeMenuPosition(
  anchor: OverlayRect,
  menu: OverlaySize,
  viewport: OverlaySize,
  options: {
    horizontal?: 'left' | 'right';
    vertical?: 'top' | 'bottom';
    alignToRow?: boolean;
    gap?: number;
    margin?: number;
  } = {}
): MenuPosition {
  const gap = options.gap ?? 0;
  const margin = options.margin ?? 10;
  const preferredHorizontal = options.horizontal ?? 'right';
  const preferredVertical = options.vertical ?? 'bottom';
  const horizontalPositions = {
    right: anchor.right + gap,
    left: anchor.left - menu.width - gap,
  };
  const verticalPositions = options.alignToRow
    ? { bottom: anchor.top, top: anchor.bottom - menu.height }
    : { bottom: anchor.bottom + gap, top: anchor.top - menu.height - gap };
  const fitsX = (x: number) => x >= margin && x + menu.width <= viewport.width - margin;
  const fitsY = (y: number) => y >= margin && y + menu.height <= viewport.height - margin;
  const otherHorizontal = preferredHorizontal === 'right' ? 'left' : 'right';
  const otherVertical = preferredVertical === 'bottom' ? 'top' : 'bottom';

  let horizontal = preferredHorizontal;
  if (!fitsX(horizontalPositions[horizontal])) {
    if (fitsX(horizontalPositions[otherHorizontal])) horizontal = otherHorizontal;
    else {
      const available = {
        right: viewport.width - anchor.right - gap - margin,
        left: anchor.left - gap - margin,
      };
      horizontal =
        available[otherHorizontal] > available[preferredHorizontal]
          ? otherHorizontal
          : preferredHorizontal;
    }
  }

  let vertical = preferredVertical;
  if (!fitsY(verticalPositions[vertical])) {
    if (fitsY(verticalPositions[otherVertical])) vertical = otherVertical;
    else {
      const available = {
        bottom: viewport.height - anchor.bottom - gap - margin,
        top: anchor.top - gap - margin,
      };
      vertical =
        available[otherVertical] > available[preferredVertical] ? otherVertical : preferredVertical;
    }
  }

  const maxX = Math.max(margin, viewport.width - menu.width - margin);
  const maxY = Math.max(margin, viewport.height - menu.height - margin);

  return {
    x: Math.min(Math.max(horizontalPositions[horizontal], margin), maxX),
    y: Math.min(Math.max(verticalPositions[vertical], margin), maxY),
    horizontal,
    vertical,
  };
}

export function computeOverlayPlacement(
  placement: OverlayPlacement,
  anchor: OverlayRect,
  overlay: OverlaySize,
  viewport: OverlaySize
): OverlayPlacement {
  if (placement === 'right' && anchor.right + overlay.width > viewport.width) return 'left';
  if (placement === 'left' && anchor.left - overlay.width < 0) return 'right';
  if (placement === 'top' && anchor.top - overlay.height < 0) return 'bottom';
  if (placement === 'bottom' && anchor.bottom + overlay.height > viewport.height) return 'top';
  return placement;
}

export class OverlayPortal {
  readonly element: HTMLElement;
  private readonly source: HTMLElement;
  private readonly styleObserver?: MutationObserver;
  private readonly scope?: OverlayScope;
  private readonly contentTargets?: OverlayContentTargets;

  private readonly reposition = (): void => {
    this.element.dispatchEvent(new Event('gt-overlay-reposition'));
  };

  constructor(
    type: OverlayType,
    content: DocumentFragment | string,
    source: HTMLElement,
    onMask?: () => void,
    options: OverlayPortalOptions = {}
  ) {
    this.source = source;
    this.scope = overlayScope(source);
    this.element = document.createElement('div');
    this.element.dataset.gtOverlay = type;
    const layer = document.createElement('div');
    layer.setAttribute('part', 'layer');
    this.element.append(layer);

    if (type === 'dialog' || type === 'drawer' || (type === 'popup' && options.overlay)) {
      const mask = document.createElement('div');
      mask.dataset.overlayMask = '';
      mask.setAttribute('part', 'mask');
      layer.append(mask);
      mask.addEventListener('click', () => {
        if (this.interactive) onMask?.();
      });
    }

    const panel = document.createElement(
      type === 'tooltip' || type === 'select' || type === 'popup' ? 'div' : 'section'
    );
    panel.className = 'panel';
    panel.setAttribute('part', 'panel');
    panel.setAttribute(
      'role',
      type === 'tooltip' ? 'tooltip' : type === 'select' ? 'listbox' : 'dialog'
    );
    if (type === 'dialog' || type === 'drawer') {
      panel.setAttribute('aria-modal', 'true');
      panel.tabIndex = -1;
    }
    layer.append(panel);

    const header = document.createElement('header');
    header.setAttribute('part', 'header');
    const body = document.createElement('div');
    body.setAttribute('part', 'body');
    const footer = document.createElement('footer');
    footer.setAttribute('part', 'footer');
    panel.append(header, body, footer);

    const drawerScrollbar = type === 'drawer' ? document.createElement('gt-scrollbar') : undefined;
    if (drawerScrollbar) {
      drawerScrollbar.setAttribute('x', 'false');
      drawerScrollbar.setAttribute('y', 'true');
      drawerScrollbar.setAttribute('size', '6');
      drawerScrollbar.setAttribute('smooth-wheel', 'true');
      drawerScrollbar.style.display = 'block';
      drawerScrollbar.style.flex = '1 1 0';
      drawerScrollbar.style.minHeight = '0';
      drawerScrollbar.style.height = '100%';
      body.append(drawerScrollbar);
    }

    if (typeof content === 'string') {
      (drawerScrollbar ?? body).textContent = content;
    } else {
      for (const node of Array.from(content.childNodes)) {
        const slot = node instanceof HTMLElement ? node.getAttribute('slot') : null;
        if (slot === 'header') header.append(node);
        else if (slot === 'footer') footer.append(node);
        else (drawerScrollbar ?? body).append(node);
      }
      if (this.scope && ['gt-dialog', 'gt-drawer', 'gt-menu', 'gt-popup-surface'].includes(source.localName)) {
        this.contentTargets = { header, body: drawerScrollbar ?? body, footer };
        this.scope.content(source, this.contentTargets);
      }
    }

    this.copyVariables();
    if (typeof MutationObserver !== 'undefined') {
      this.styleObserver = new MutationObserver(() => this.copyVariables());
      this.styleObserver.observe(this.source, {
        attributes: true,
        attributeFilter: ['class', 'style'],
      });
      this.styleObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style'],
      });
    }
    (this.scope?.target() ?? options.target ?? document.body).append(this.element);
    window.addEventListener('resize', this.reposition);
    window.addEventListener('scroll', this.reposition, true);
  }

  get interactive() {
    return this.scope?.interactive() ?? true;
  }

  acceptsKey(event: KeyboardEvent) {
    if (!this.scope) return true;
    const path = event.composedPath();
    return this.interactive && (path.includes(this.element) || path.includes(this.source));
  }

  destroy(): boolean {
    window.removeEventListener('resize', this.reposition);
    window.removeEventListener('scroll', this.reposition, true);
    this.styleObserver?.disconnect();
    if (this.contentTargets) {
      const { header, body, footer } = this.contentTargets;
      this.source.append(
        ...Array.from(header.childNodes),
        ...Array.from(body.childNodes),
        ...Array.from(footer.childNodes)
      );
      this.scope!.content(this.source);
    }
    this.element.remove();
    return !!this.contentTargets;
  }

  private copyVariables(): void {
    const styles = getComputedStyle(this.source);
    const names = new Set<string>();

    this.element.style.fontFamily = styles.fontFamily;
    this.element.style.fontSize = styles.fontSize;
    this.element.style.fontWeight = styles.fontWeight;
    this.element.style.lineHeight = styles.lineHeight;
    this.element.style.letterSpacing = styles.letterSpacing;

    for (const name of ['--ui-font-family', '--app-font-family', '--gt-font-family'])
      names.add(name);
    const defaults = overlayVariableDefaults[this.element.dataset.gtOverlay as OverlayType] ?? {};
    for (const name of Object.keys(defaults)) names.add(name);
    for (let index = 0; index < styles.length; index += 1) {
      const name = styles.item(index);
      if (name.startsWith('--gt-') || name.startsWith('--ui-') || name.startsWith('--app-'))
        names.add(name);
    }
    const inlineStyle = this.source.getAttribute('style') ?? '';
    for (const match of inlineStyle.matchAll(/(--(?:gt|ui|app)-[\w-]+)\s*:/g)) names.add(match[1]);
    for (const name of names) {
      const value = styles.getPropertyValue(name) || this.source.style.getPropertyValue(name);
      this.element.style.setProperty(name, value || defaults[name] || '');
    }
  }
}
