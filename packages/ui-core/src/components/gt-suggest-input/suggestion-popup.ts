import { OverlayPortal } from '../../utils/overlay-controller';
import { isEventOutside } from '../../utils/outside-click';
export interface SuggestionOption {
  label: string;
  value: string;
}
let sequence = 0;
/** Browser-only listbox portal shared by editable suggestion controls. */
export class SuggestionPopup {
  readonly id = `gt-suggestions-${++sequence}`;
  private portal?: OverlayPortal;
  private options: SuggestionOption[] = [];
  private active = -1;
  constructor(
    private host: HTMLElement,
    private input: HTMLInputElement,
    private kind: 'suggest' | 'font',
    private select: (option: SuggestionOption) => void,
    private close: () => void
  ) {}
  show(options: SuggestionOption[], active: number, selected = '', hint = ''): void {
    this.options = options;
    this.active = Math.max(-1, Math.min(active, options.length - 1));
    if (!this.portal) {
      this.portal = new OverlayPortal('select', document.createDocumentFragment(), this.host);
      this.portal.element.setAttribute(`data-gt-${this.kind}-panel`, '');
      this.portal.element.addEventListener('gt-overlay-reposition', this.position);
      document.addEventListener('pointerdown', this.outside, true);
    }
    const panel = this.portal.element.querySelector<HTMLElement>('[part="panel"]')!;
    panel.id = this.id;
    panel.setAttribute('aria-label', this.kind === 'font' ? '本机字体' : '建议');
    const list = document.createElement('div');
    list.dataset.selectOptions = '';
    options.forEach((option, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.id = `${this.id}-${index}`;
      item.dataset.index = String(index);
      item.dataset.value = option.value;
      item.setAttribute('role', 'option');
      item.setAttribute('part', 'option');
      item.setAttribute('aria-selected', String(option.value === selected));
      item.textContent = option.label;
      item.addEventListener('mouseenter', () => this.highlight(index));
      item.addEventListener('pointerdown', (event) => event.preventDefault());
      item.addEventListener('mousedown', (event) => event.preventDefault());
      item.addEventListener('click', () => this.select(option));
      list.append(item);
    });
    if (hint) {
      const message = document.createElement('p');
      message.setAttribute('part', 'hint');
      message.textContent = hint;
      list.append(message);
    }
    const body = this.portal.element.querySelector('[part="body"]')!;
    while (body.firstChild) body.removeChild(body.firstChild);
    body.append(list);
    this.highlight(this.active);
    this.position();
  }
  get highlightedIndex(): number {
    return this.active;
  }
  highlight(index: number): void {
    this.active = index;
    this.portal?.element
      .querySelectorAll<HTMLElement>('[part="option"]')
      .forEach((item, itemIndex) => {
        if (itemIndex === index) item.setAttribute('data-highlighted', '');
        else item.removeAttribute('data-highlighted');
        if (itemIndex === index && typeof item.scrollIntoView === 'function')
          item.scrollIntoView({ block: 'nearest' });
      });
    if (index >= 0) this.input.setAttribute('aria-activedescendant', `${this.id}-${index}`);
    else this.input.removeAttribute('aria-activedescendant');
  }
  move(direction: 1 | -1, wrap: boolean): void {
    if (!this.options.length) return;
    const next = this.active + direction;
    this.highlight(
      wrap
        ? (next + this.options.length) % this.options.length
        : Math.max(0, Math.min(this.options.length - 1, next))
    );
  }
  selectActive(): boolean {
    const option = this.options[this.active];
    if (!option) return false;
    this.select(option);
    return true;
  }
  destroy(): void {
    document.removeEventListener('pointerdown', this.outside, true);
    this.portal?.destroy();
    this.portal = undefined;
    this.input.removeAttribute('aria-activedescendant');
  }
  private outside = (event: Event): void => {
    const panel = this.portal?.element.querySelector<HTMLElement>('[part="panel"]');
    if (isEventOutside(event, [this.host, panel])) this.close();
  };
  private position = (): void => {
    const panel = this.portal?.element.querySelector<HTMLElement>('[part="panel"]');
    if (!panel) return;
    const anchor = this.host.getBoundingClientRect();
    const margin = 8;
    const availableBelow = Math.max(0, window.innerHeight - anchor.bottom - margin - 6);
    const availableAbove = Math.max(0, anchor.top - margin - 6);
    const desired = Math.min(
      this.kind === 'font' ? 260 : window.innerHeight * 0.45,
      Math.max(44, this.options.length * 44 + 10)
    );
    const upward = availableBelow < desired && availableAbove > availableBelow;
    const height = Math.min(desired, upward ? availableAbove : availableBelow);
    const width = Math.max(0, Math.min(anchor.width, window.innerWidth - margin * 2));
    panel.dataset.placement = upward ? 'top' : 'bottom';
    panel.style.position = 'fixed';
    panel.style.width = `${width}px`;
    panel.style.minWidth = '0';
    panel.style.maxHeight = `${height}px`;
    panel.style.overflowY = 'auto';
    panel.style.left = `${Math.max(margin, Math.min(anchor.left, window.innerWidth - width - margin))}px`;
    panel.style.top = `${Math.max(margin, upward ? anchor.top - height - 6 : anchor.bottom + 6)}px`;
  };
}
