export type StoryElement = HTMLElement & Record<string, unknown>;
export type StoryArgs = Record<string, unknown>;

function isPropertyValue(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function propertyName(name: string): string {
  return name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

function isAttributeName(name: string): boolean {
  return name.startsWith('aria-') || name.startsWith('data-') || name === 'slot';
}

export function renderElement(
  tag: string,
  args: StoryArgs = {},
  content = '',
): StoryElement {
  const element = document.createElement(tag) as StoryElement;

  for (const [key, value] of Object.entries(args)) {
    if (key.startsWith('on') && typeof value === 'function') continue;
    if (!isAttributeName(key)) {
      element[propertyName(key)] = value;
      continue;
    }
    if (value !== undefined && value !== null && value !== false) {
      element.setAttribute(key, value === true ? '' : String(value));
    }
  }

  if (content) element.innerHTML = content;
  return element;
}

export function withEvents(element: StoryElement, args: StoryArgs): StoryElement {
  for (const [key, value] of Object.entries(args)) {
    if (!key.startsWith('on') || typeof value !== 'function') continue;
    const eventName = key.slice(2).replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    element.addEventListener(eventName, (event) => value(event));
  }
  return element;
}

export function storyContainer(content: HTMLElement, width = 'min(100%, 520px)'): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.style.width = width;
  wrapper.style.minHeight = '80px';
  wrapper.style.padding = '24px';
  wrapper.style.boxSizing = 'border-box';
  wrapper.append(content);
  return wrapper;
}
