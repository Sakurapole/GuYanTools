import type { AppMotionPreference } from '@/contracts/app_config';

const MOTION_ATTRIBUTE = 'data-app-motion';

export function applyAppMotionPreference(preference: AppMotionPreference, systemReduced: boolean) {
  const root = document.documentElement;
  if (!root) return;

  const reduced = preference === 'reduced' || (preference === 'system' && systemReduced);
  const value = reduced ? 'reduce' : 'no-preference';
  if (root.getAttribute(MOTION_ATTRIBUTE) === value) return;

  root.style.setProperty('--gt-motion-preference', value);
  root.setAttribute(MOTION_ATTRIBUTE, value);
}

export function isAppMotionReduced() {
  return document.documentElement.getAttribute(MOTION_ATTRIBUTE) === 'reduce';
}

export function watchAppMotion(listener: (reduced: boolean) => void) {
  const observer = new MutationObserver(() => listener(isAppMotionReduced()));
  observer.observe(document.documentElement, { attributeFilter: [MOTION_ATTRIBUTE] });
  listener(isAppMotionReduced());
  return () => observer.disconnect();
}
