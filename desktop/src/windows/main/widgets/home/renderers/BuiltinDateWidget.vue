<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { WidgetRenderItem } from '../widget_size';
import type { DateWidgetConfig } from '../../../types/grid';
import { resolveWidgetSizeTier } from '../widget_size';
import { normalizeWidgetConfig } from '../registry';

const props = defineProps<{
  item: WidgetRenderItem;
  interactive?: boolean;
}>();

const now = ref(new Date());
const timer = ref<number | null>(null);
const config = computed(
  () => normalizeWidgetConfig('date', props.item.widgetConfig) as DateWidgetConfig
);
const sizeTier = computed(() => resolveWidgetSizeTier(props.item.colSpan, props.item.rowSpan));
const isCompact = computed(() => sizeTier.value === 'compact');
const isLarge = computed(() => sizeTier.value === 'expanded');

const dateFormatter = computed(
  () =>
    new Intl.DateTimeFormat('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    })
);

const yearFormatter = computed(
  () =>
    new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
    })
);

const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' });
const monthGrid = computed(() => {
  const current = now.value;
  const firstDay = new Date(current.getFullYear(), current.getMonth(), 1);
  const lastDay = new Date(current.getFullYear(), current.getMonth() + 1, 0);
  const weekStartsOnSunday = config.value.weekStartsOn === 'sunday';
  const firstWeekday = firstDay.getDay();
  const offset = weekStartsOnSunday ? firstWeekday : (firstWeekday + 6) % 7;
  const cells: Array<{ day: number | null; today: boolean }> = [];

  for (let i = 0; i < offset; i += 1) {
    cells.push({ day: null, today: false });
  }

  for (let day = 1; day <= lastDay.getDate(); day += 1) {
    cells.push({
      day,
      today: day === current.getDate(),
    });
  }

  while (cells.length % 7 !== 0) {
    cells.push({ day: null, today: false });
  }

  return cells;
});

const weekNumber = computed(
  () => Math.floor(monthGrid.value.findIndex((cell) => cell.today) / 7) + 1
);

const weekDays = computed(() =>
  monthGrid.value.slice((weekNumber.value - 1) * 7, weekNumber.value * 7)
);
const weekOverview = computed(
  () => props.item.wall && !isLarge.value && props.item.colSpan >= 3 && props.item.rowSpan === 2
);

onMounted(() => {
  timer.value = window.setInterval(() => {
    now.value = new Date();
  }, 60000);
});

onBeforeUnmount(() => {
  if (timer.value) clearInterval(timer.value);
});
</script>

<template>
  <div
    class="date-widget"
    :class="{
      'date-widget--compact': isCompact,
      'date-widget--large': isLarge,
      'date-widget--wall': item.wall,
      'date-widget--focused': item.focused,
      'date-widget--week': weekOverview,
      'date-widget--tiny': item.wall && (item.rowSpan === 1 || item.colSpan === 1),
    }"
  >
    <div class="date-widget__top">
      <div class="date-widget__year">{{ yearFormatter.format(now) }}</div>
      <div class="date-widget__headline">
        {{ item.wall ? weekday.format(now) : dateFormatter.format(now) }}
      </div>
      <div class="date-widget__day">{{ now.getDate() }}</div>
      <div
        v-if="item.wall && (isLarge || weekOverview) && config.showWeekNumber"
        class="date-widget__week"
      >
        本月第 {{ weekNumber }} 周
      </div>
    </div>

    <div v-if="!isCompact && (!item.wall || isLarge || weekOverview)" class="date-widget__weekdays">
      <span
        v-for="label in config.weekStartsOn === 'sunday'
          ? ['日', '一', '二', '三', '四', '五', '六']
          : ['一', '二', '三', '四', '五', '六', '日']"
        :key="label"
        >{{ label }}</span
      >
    </div>

    <div v-if="isLarge || weekOverview" class="date-widget__grid">
      <span
        v-for="(cell, index) in weekOverview ? weekDays : monthGrid"
        :key="index"
        :class="{ active: cell.today, muted: !cell.day }"
      >
        {{ cell.day ?? '' }}
      </span>
    </div>

    <div v-else-if="item.wall && !isCompact && config.showWeekNumber" class="date-widget__summary">
      本月第 {{ weekNumber }} 周
    </div>
    <div v-else-if="!item.wall && !isCompact" class="date-widget__summary">
      <span>本月第 {{ Math.ceil(now.getDate() / 7) }} 周</span>
      <span v-if="config.showWeekNumber">周序 {{ Math.ceil((now.getDate() + 6) / 7) }}</span>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.date-widget {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 100%;
  padding: 16px;
  box-sizing: border-box;
  color: var(--widget-text-primary, #eff6ff);
}

.date-widget__top {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex-shrink: 0;
}

.date-widget__year {
  font-size: 12px;
  opacity: 0.82;
}

.date-widget__headline {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.2;
}

.date-widget__day {
  font-size: 42px;
  font-weight: 800;
  line-height: 1;
  flex-shrink: 0;
}

.date-widget__weekdays,
.date-widget__summary {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  font-size: 11px;
  opacity: 0.82;
}

.date-widget__summary {
  display: flex;
  gap: 10px;
}

.date-widget__grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  grid-template-rows: repeat(6, minmax(0, 1fr));
  gap: 3px;
  font-size: 11px;
  min-height: 0;
  flex: 1;
}

.date-widget__grid span {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  border-radius: 8px;
  background: color-mix(in srgb, var(--widget-text-primary, #eff6ff) 8%, transparent);
  line-height: 1;
}

.date-widget__grid span.active {
  background: color-mix(in srgb, var(--widget-text-primary, #eff6ff) 22%, transparent);
  font-weight: 700;
}

.date-widget__grid span.muted {
  background: transparent;
}

.date-widget--compact .date-widget__headline {
  font-size: 16px;
}

.date-widget--compact .date-widget__day {
  font-size: 38px;
}

.date-widget--large {
  gap: 6px;
}

.date-widget--large .date-widget__top {
  gap: 2px;
}

.date-widget--large .date-widget__year {
  font-size: 11px;
}

.date-widget--large .date-widget__headline {
  font-size: 14px;
}

.date-widget--large .date-widget__day {
  font-size: 26px;
}

.date-widget--large .date-widget__weekdays {
  font-size: 10px;
  gap: 3px;
}

.date-widget--large .date-widget__grid {
  font-size: 10px;
}

.date-widget--wall {
  padding: 14px;
  gap: 6px;
  font-variant-numeric: tabular-nums;

  .date-widget__top {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
  }
  .date-widget__headline {
    font-size: 15px;
    font-weight: 550;
  }
  .date-widget__day {
    grid-row: 1 / 3;
    grid-column: 2;
    font-size: 38px;
    font-weight: 650;
  }
  .date-widget__weekdays {
    text-align: center;
    font-size: 11px;
  }
  .date-widget__grid {
    font-size: 12px;
    grid-template-rows: none;
    grid-auto-rows: minmax(0, 1fr);
    span {
      border-radius: 0;
      background: transparent;
    }
    .active {
      color: var(--ui-button-primary-text);
      background: var(--ui-button-primary-bg);
    }
  }

  &.date-widget--large:not(.date-widget--focused) {
    .date-widget__top {
      grid-template-columns: minmax(0, 1fr) auto auto;
      column-gap: 14px;
    }
    .date-widget__day {
      grid-column: 3;
    }
    .date-widget__week {
      grid-column: 2;
      grid-row: 1 / 3;
      font-size: 12px;
      opacity: 0.8;
    }
  }

  &.date-widget--compact,
  &:not(.date-widget--large) {
    justify-content: center;

    .date-widget__top {
      display: flex;
      align-items: flex-start;
      gap: 6px;
    }
    .date-widget__day {
      order: -1;
      font-size: 56px;
    }
    .date-widget__headline {
      font-size: 13px;
    }
  }

  &.date-widget--week {
    .date-widget__top {
      flex-direction: row;
      align-items: baseline;
      gap: 8px;
    }
    .date-widget__day {
      font-size: 30px;
    }
    .date-widget__grid {
      font-size: 13px;
    }
    .date-widget__week {
      margin-left: auto;
      font-size: 11px;
      opacity: 0.8;
    }
    .date-widget__grid span {
      align-self: center;
      height: 32px;
    }
  }

  &.date-widget--tiny {
    padding: 6px;
    .date-widget__top {
      align-items: center;
      gap: 2px;
    }
    .date-widget__day {
      font-size: 30px;
    }
    .date-widget__year,
    .date-widget__summary {
      display: none;
    }
    .date-widget__headline {
      font-size: 11px;
    }
  }

  &.date-widget--focused {
    display: grid;
    grid-template-columns: 94px minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: 10px 16px;
    padding: 22px 16px;
    .date-widget__top {
      display: flex;
      grid-row: 1 / -1;
      justify-content: center;
      gap: 6px;
      border-right: 1px solid color-mix(in srgb, currentColor 25%, transparent);
      padding-right: 12px;
    }
    .date-widget__day {
      font-size: 58px;
    }
    .date-widget__headline {
      order: 1;
    }
    .date-widget__week {
      order: 2;
      font-size: 12px;
      opacity: 0.85;
    }
    .date-widget__grid {
      font-size: 14px;
    }
  }
}
</style>
