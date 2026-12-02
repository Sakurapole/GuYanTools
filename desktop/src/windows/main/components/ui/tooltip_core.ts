import { defineCustomElements } from '@guyantools/ui-core';

export type TooltipPlacement = 'top' | 'right' | 'bottom' | 'left';

export type TooltipOptions = {
  content?: string;
  placement?: TooltipPlacement;
  disabled?: boolean;
  delay?: number;
  block?: boolean;
};

const DEFAULT_DELAY = 300;

export function normalizeTooltipOptions(
  value: string | TooltipOptions | null | undefined
): Required<TooltipOptions> {
  if (typeof value === 'string') {
    return {
      content: value,
      placement: 'top',
      disabled: false,
      delay: DEFAULT_DELAY,
      block: false,
    };
  }

  return {
    content: value?.content ?? '',
    placement: value?.placement ?? 'top',
    disabled: value?.disabled ?? false,
    delay: value?.delay ?? DEFAULT_DELAY,
    block: value?.block ?? false,
  };
}

export function createTooltipController(
  trigger: HTMLElement,
  getOptions: () => string | TooltipOptions | null | undefined,
  getAnchor: () => HTMLElement = () => trigger
) {
  defineCustomElements();
  const tooltip = document.createElement('gt-tooltip');
  tooltip.style.display = 'none';
  let showTimer: number | undefined;
  let hideTimer: number | undefined;
  let destroyed = false;

  function clearTimers() {
    window.clearTimeout(showTimer);
    window.clearTimeout(hideTimer);
    showTimer = undefined;
    hideTimer = undefined;
  }

  function hide() {
    clearTimers();
    tooltip.open = false;
  }

  function sync() {
    const options = normalizeTooltipOptions(getOptions());
    trigger.setAttribute('data-gt-tooltip-trigger', '');
    trigger.toggleAttribute('data-gt-tooltip-block', options.block);
    tooltip.anchor = getAnchor();
    tooltip.content = options.content;
    tooltip.placement = options.placement;
    tooltip.disabled = options.disabled;
    if (options.disabled || !options.content) hide();
  }

  function show() {
    clearTimers();
    sync();
    const options = normalizeTooltipOptions(getOptions());
    if (options.disabled || !options.content) return;
    showTimer = window.setTimeout(() => {
      showTimer = undefined;
      if (!destroyed) {
        sync();
        const current = normalizeTooltipOptions(getOptions());
        tooltip.open = !current.disabled && Boolean(current.content);
      }
    }, options.delay);
  }

  function scheduleHide() {
    clearTimers();
    hideTimer = window.setTimeout(hide, 100);
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') hide();
  }

  sync();
  document.body.append(tooltip);
  trigger.addEventListener('mouseenter', show);
  trigger.addEventListener('mouseleave', scheduleHide);
  trigger.addEventListener('focusin', show);
  trigger.addEventListener('focusout', scheduleHide);
  trigger.addEventListener('click', hide, true);
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', handleKeyDown, true);

  return {
    sync,
    destroy() {
      destroyed = true;
      hide();
      tooltip.remove();
      trigger.removeAttribute('data-gt-tooltip-trigger');
      trigger.removeAttribute('data-gt-tooltip-block');
      trigger.removeEventListener('mouseenter', show);
      trigger.removeEventListener('mouseleave', scheduleHide);
      trigger.removeEventListener('focusin', show);
      trigger.removeEventListener('focusout', scheduleHide);
      trigger.removeEventListener('click', hide, true);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    },
  };
}
