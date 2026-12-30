export function reduced(host: HTMLElement) {
  if (host.hasAttribute('data-reduced-motion')) return true;
  const preference = getComputedStyle(host).getPropertyValue('--gt-motion-preference').trim();
  if (preference === 'reduce' || preference === 'no-preference') {
    return preference === 'reduce';
  }
  return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
export function clamp(n: number, max = 100) {
  return Number.isFinite(n) ? Math.max(0, Math.min(n, max)) : 0;
}
export function duration(host: HTMLElement, fallback = 180) {
  const value = getComputedStyle(host).getPropertyValue('--gt-motion-duration').trim();
  return /^\d+(\.\d+)?m?s$/.test(value)
    ? parseFloat(value) * (value.endsWith('ms') ? 1 : 1000)
    : fallback;
}
// Only observe components with ongoing decoration. Hidden tabs also stop CSS timelines.
export function observeMotion(host: HTMLElement) {
  let visible = true;
  const update = () => {
    if (!visible || document.hidden) host.setAttribute('data-paused', '');
    else host.removeAttribute('data-paused');
  };
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          update();
        });
  observer?.observe(host);
  document.addEventListener('visibilitychange', update);
  update();
  return () => {
    observer?.disconnect();
    document.removeEventListener('visibilitychange', update);
  };
}
// Measure before replacing the layout. Reading the current visual rect makes a reversal continuous.
export class LayoutMotion {
  private running = new Map<HTMLElement, Animation>();
  private before = new Map<string, DOMRect>();
  capture(elements: HTMLElement[]) {
    this.before.clear();
    for (const el of elements) this.before.set(el.dataset.key!, el.getBoundingClientRect());
    this.cancel();
  }
  play(host: HTMLElement, elements: HTMLElement[]) {
    if (!this.before.size || reduced(host)) {
      this.before.clear();
      return;
    }
    const easing =
      getComputedStyle(host).getPropertyValue('--gt-motion-curve').trim() ||
      'cubic-bezier(.2,.8,.2,1)';
    const options = {
      duration: duration(host),
      easing:
        typeof CSS !== 'undefined' && CSS.supports?.('animation-timing-function', easing)
          ? easing
          : 'ease',
    };
    const boxes = elements.map((el) => el.getBoundingClientRect());
    elements.forEach((el, i) => {
      const a = this.before.get(el.dataset.key!),
        b = boxes[i];
      if (!a || !b.width || !b.height || !el.animate) return;
      const x = a.left - b.left,
        y = a.top - b.top;
      if (!x && !y && a.width === b.width && a.height === b.height) return;
      const animation = el.animate(
        [
          {
            transformOrigin: '0 0',
            transform: `translate(${x}px,${y}px) scale(${a.width / b.width},${a.height / b.height})`,
          },
          { transformOrigin: '0 0', transform: 'none' },
        ],
        options
      );
      this.running.set(el, animation);
      animation.onfinish = () => this.running.delete(el);
    });
    this.before.clear();
  }
  private cancel() {
    for (const animation of this.running.values()) {
      animation.onfinish = null;
      animation.cancel();
    }
    this.running.clear();
  }
  destroy() {
    this.cancel();
    this.before.clear();
  }
}
