export interface OverlayContentTargets {
  header: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
}

export interface OverlayScope {
  target(): HTMLElement;
  interactive(): boolean;
  content(owner: HTMLElement, targets?: OverlayContentTargets): void;
}

// Stencil custom-element bundles and their host share this key across module instances.
export const overlayScopeKey = Symbol.for('guyantools.overlay-scope');

export function overlayScope(owner: HTMLElement) {
  let root = owner.getRootNode();
  while (root instanceof ShadowRoot) {
    const scope = Reflect.get(root, overlayScopeKey) as OverlayScope | undefined;
    if (scope) return scope;
    root = root.host.getRootNode();
  }
}

export function deepestActiveElement() {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active instanceof HTMLElement ? active : null;
}

// Tab follows the composed tree, including controls assigned to a field or scrollbar slot.
export function overlayTabStops(panel: HTMLElement): HTMLElement[] {
  const stops: HTMLElement[] = [];
  function visit(element: Element) {
    if (element.hasAttribute('hidden') || element.hasAttribute('inert')) return;
    const control = element as HTMLElement;
    if (
      control.tabIndex >= 0 &&
      !control.matches(':disabled') &&
      control.checkVisibility?.() !== false
    )
      stops.push(control);
    const children =
      element.localName === 'slot'
        ? (element as HTMLSlotElement).assignedElements({ flatten: true })
        : Array.from((element.shadowRoot ?? element).children);
    children.forEach(visit);
  }
  Array.from(panel.children).forEach(visit);
  return stops;
}
