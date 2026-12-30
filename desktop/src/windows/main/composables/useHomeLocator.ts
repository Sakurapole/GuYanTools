import { readonly, shallowRef, watchEffect } from 'vue';

// Only the active category can answer a topbar request. KeepAlive and category
// transitions can briefly leave two canvases mounted in the same renderer.
const current = shallowRef<() => void>();
export const homeCardLocator = readonly(current);

export function useHomeLocator(enabled: () => boolean, locate: () => void) {
  watchEffect((cleanup) => {
    if (!enabled()) return;
    current.value = locate;
    cleanup(() => {
      if (current.value === locate) current.value = undefined;
    });
  });
}
