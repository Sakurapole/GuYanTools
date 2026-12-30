// Traverse shadow boundaries for Stencil controls. The scrollbar viewport itself
// is content, so a drag on a card's title must still reach the wall.
const controls = [
  'button',
  'a',
  'input',
  'textarea',
  'select',
  '[contenteditable=true]',
  '[role=button]',
  '[role=slider]',
  '[role=tab]',
  '[role=option]',
  '[role=checkbox]',
  '[data-no-drag]',
  '[part^="thumb-"]',
  '[part^="rail-"]',
  'gt-input',
  'gt-button',
  'gt-icon-button',
  'gt-select',
  'gt-range',
  'gt-checkbox',
  'gt-switch',
].join(',');

export function isWidgetControl(event: Event) {
  for (const node of event.composedPath()) {
    if (!(node instanceof Element)) continue;
    if (node.classList.contains('grid-item')) break;
    if (node.matches(controls)) return true;
  }
  return false;
}
