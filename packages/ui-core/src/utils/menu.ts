export function getSubmenu(item: HTMLElement): HTMLGtMenuElement | undefined {
  return Array.from(item.children).find(
    (child): child is HTMLGtMenuElement =>
      child.tagName === 'GT-MENU' && child.getAttribute('slot') === 'submenu'
  );
}

export function menuItemForEvent(event: Event): HTMLGtMenuItemElement | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const host = (target.getRootNode() as ShadowRoot).host;
  return target.closest('gt-menu-item') ?? host?.closest('gt-menu-item') ?? null;
}
