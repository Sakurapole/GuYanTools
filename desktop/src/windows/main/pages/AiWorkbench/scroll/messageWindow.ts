// Derived from DeepChat useMessageWindow and useMessageVirtualization (Apache-2.0).
// GuYanTools uses plain message IDs, a measured row cache and one contiguous range.
// Source revisions and license: ../THIRD_PARTY.md.
import { computed, ref, shallowRef, triggerRef, type ComputedRef, type ObjectDirective } from 'vue';
import type { AiMessage } from '@/contracts/ai_workbench';
export type Entry = { id: string; top: number; bottom: number };

function estimate(m: AiMessage) {
  const base = m.role === 'user' ? 74 : 116;
  const media = m.attachments.length ? 180 : 0;
  return Math.min(1400, base + media + Math.ceil(m.text.length / 68) * 25);
}

export function messageRange(rows: Entry[], top: number, height: number, overscan = 700) {
  const count = rows.length;
  if (count <= 60) return { start: 0, end: count, before: 0, after: 0 };
  const total = rows[count - 1].bottom;
  const lowerBound = (edge: 'top' | 'bottom', offset: number) => {
    let lo = 0,
      hi = count;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (rows[mid][edge] < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const start = Math.min(count - 1, lowerBound('bottom', Math.max(0, top - overscan)));
  const end = Math.min(count, Math.max(start + 1, lowerBound('top', top + height + overscan)));
  return { start, end, before: rows[start].top, after: total - rows[end - 1].bottom };
}

export function useMessageWindow(
  messages: ComputedRef<AiMessage[]>,
  following: () => boolean,
  anchor: (delta: number) => void
) {
  const measurements = shallowRef(new Map<string, number>());
  const scrollTop = ref(0),
    viewportHeight = ref(720);
  const rows = computed(() => {
    let top = 0;
    const sizes = measurements.value;
    return messages.value.map((m) => {
      const h = sizes.get(m.id) ?? estimate(m);
      const entry = { id: m.id, top, bottom: top + h };
      top += h;
      return entry;
    });
  });
  const range = computed(() => {
    const total = rows.value.at(-1)?.bottom ?? 0;
    return messageRange(
      rows.value,
      following() ? Math.max(0, total - viewportHeight.value) : scrollTop.value,
      viewportHeight.value
    );
  });
  const visible = computed(() => messages.value.slice(range.value.start, range.value.end));
  let observer: ResizeObserver | undefined;
  const measure: ObjectDirective<HTMLElement> = {
    mounted(el) {
      observer ??= new ResizeObserver((entries) => {
        if (messages.value.length <= 60) return;
        const sizes = measurements.value;
        let changed = false,
          adjustment = 0;
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.message;
          if (!id || !e.target.isConnected || !e.contentRect.height) continue;
          const h = Math.ceil(e.contentRect.height);
          if (sizes.get(id) === h) continue;
          const row = rows.value.find((r) => r.id === id);
          if (!row) continue;
          if (row.bottom <= scrollTop.value) adjustment += h - (row.bottom - row.top);
          sizes.set(id, h);
          changed = true;
        }
        if (!changed) return;
        triggerRef(measurements);
        if (adjustment && !following()) anchor(adjustment);
      });
      observer.observe(el);
    },
    beforeUnmount(el) {
      observer?.unobserve(el);
    },
  };
  function sync(el: HTMLElement) {
    if (!el.clientHeight) return;
    viewportHeight.value = el.clientHeight;
    scrollTop.value = el.scrollTop;
  }
  function reset() {
    measurements.value = new Map();
    scrollTop.value = 0;
  }
  return { range, visible, measure, sync, reset, dispose: () => observer?.disconnect() };
}
