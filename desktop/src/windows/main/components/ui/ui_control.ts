/** Access the published `control` part for native measurement/selection workflows. */
export function findUiControl(source: Element | Event | null | undefined): HTMLInputElement | HTMLTextAreaElement | null {
  const element = source instanceof Event
    ? source.composedPath().find((node): node is Element => node instanceof Element) ?? (source.target instanceof Element ? source.target : null)
    : source;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element;
  const control = element?.shadowRoot?.querySelector('[part~="control"]');
  return control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement ? control : null;
}
