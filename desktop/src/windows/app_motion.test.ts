import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_APP_MOTION_PREFERENCE, type AppMotionPreference } from '@/contracts/app_config';
import { applyAppMotionPreference, isAppMotionReduced, watchAppMotion } from './app_motion';

afterEach(() => {
  document.documentElement.removeAttribute('data-app-motion');
  document.documentElement.style.removeProperty('--gt-motion-preference');
});

describe('app motion preference', () => {
  it.each<[AppMotionPreference, boolean, boolean]>([
    [DEFAULT_APP_MOTION_PREFERENCE, true, false],
    ['enabled', false, false],
    ['reduced', true, true],
    ['reduced', false, true],
    ['system', true, true],
    ['system', false, false],
  ])('applies %s with system reduced motion set to %s', (preference, systemReduced, expected) => {
    applyAppMotionPreference(preference, systemReduced);

    expect(isAppMotionReduced()).toBe(expected);
    expect(document.documentElement.style.getPropertyValue('--gt-motion-preference')).toBe(
      expected ? 'reduce' : 'no-preference'
    );
  });

  it('updates mounted consumers when the effective preference changes', async () => {
    applyAppMotionPreference('enabled', true);
    const observed: boolean[] = [];
    const stop = watchAppMotion((reduced) => observed.push(reduced));
    try {
      applyAppMotionPreference('system', true);
      await Promise.resolve();
      applyAppMotionPreference('system', false);
      await Promise.resolve();

      expect(observed).toEqual([false, true, false]);
    } finally {
      stop();
    }
  });
});
