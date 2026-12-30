<script lang="ts">
import type { ComputedRef, InjectionKey } from 'vue';
import type { AppSettingsTabId } from '@/contracts/app_config';

export const settingsGroupContext: InjectionKey<{
  tab: ComputedRef<AppSettingsTabId | undefined>;
  expanded: Set<string>;
}> = Symbol('settings-groups');
</script>

<script lang="ts" setup>
import { computed, inject } from 'vue';
import SettingsIcon from './SettingsIcon.vue';

const props = defineProps<{
  title: string;
  summary: string;
  variant?: 'plugin' | 'plain';
}>();
const groups = inject(settingsGroupContext, undefined);
const key = computed(() => `${groups?.tab.value}/${props.title}`);
const open = computed(() => groups?.expanded.has(key.value));

function toggle() {
  if (open.value) groups?.expanded.delete(key.value);
  else groups?.expanded.add(key.value);
}

function disableLeavingControls(element: Element) {
  element.setAttribute('inert', '');
}
</script>

<template>
  <div v-if="groups?.tab.value" class="settings-block-slot">
    <details class="settings-block" :open="open">
      <summary :aria-label="title" :aria-description="summary" @click.prevent="toggle">
        <span>
          <strong>{{ title }}</strong>
          <small aria-hidden="true">{{ summary }}</small>
        </span>
        <SettingsIcon name="chevron" />
      </summary>
      <Transition name="group-reveal" @before-leave="disableLeavingControls">
        <div v-if="open" class="settings-block__reveal">
          <div class="settings-block__body" :class="{ 'settings-block__body--plugin': variant }">
            <slot />
          </div>
        </div>
      </Transition>
    </details>
  </div>
  <slot v-else-if="variant === 'plain'" />
  <div
    v-else-if="variant === 'plugin'"
    class="settings-card ui-glass-surface ui-glass-surface--strong"
  >
    <slot />
  </div>
  <section v-else class="settings-group">
    <h3>{{ title }}</h3>
    <slot />
  </section>
</template>

<style lang="scss" scoped>
.settings-block {
  --settings-block-radius: var(--ui-layout-card-radius, 0px);
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--settings-block-radius);
  background: var(--ui-surface-panel);
  color: var(--ui-text-primary);
  overflow-wrap: anywhere;
  interpolate-size: allow-keywords;
  transition: border-color var(--ui-motion-duration-fast) var(--ui-motion-ease-standard);

  // Keep the leaving slot paintable until Vue has finished its height transition.
  &::details-content {
    content-visibility: visible;
  }

  &:hover,
  &[open] {
    border-color: var(--ui-border-accent);
  }

  summary {
    display: flex;
    border-radius: var(--settings-block-radius);
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 84px;
    box-sizing: border-box;
    padding: 14px 18px;
    cursor: pointer;
    user-select: none;
    list-style: none;
    line-height: 1.45;
    transition:
      background-color var(--ui-motion-duration-fast) var(--ui-motion-ease-standard),
      min-height var(--ui-motion-duration-base) var(--ui-motion-ease-standard),
      padding var(--ui-motion-duration-base) var(--ui-motion-ease-standard);

    &:hover {
      background: color-mix(in srgb, var(--primary-color) 6%, transparent);
    }

    &:focus-visible {
      outline: 2px solid var(--gt-color-primary);
      outline-offset: -2px;
    }
  }

  strong {
    font-size: var(--ui-font-size-lg);
    font-weight: 650;
  }

  small {
    display: block;
    height: auto;
    overflow: clip;
    margin-top: 5px;
    color: var(--ui-text-secondary);
    font-size: var(--ui-font-size-sm);
    transition:
      height var(--ui-motion-duration-base) var(--ui-motion-ease-standard),
      margin-top var(--ui-motion-duration-base) var(--ui-motion-ease-standard),
      opacity var(--ui-motion-duration-fast) var(--ui-motion-ease-standard);
  }

  svg {
    flex: none;
    color: var(--ui-text-muted);
    transition: transform var(--ui-motion-duration-base) var(--ui-motion-ease-standard);
  }

  // Start shrinking the summary on the same frame that the body starts growing.
  &[open]:not(:has(.group-reveal-enter-from)) summary,
  &:has(.group-reveal-leave-from) summary {
    min-height: 46px;
    padding-block: 10px;
    border-bottom-right-radius: 0;
    border-bottom-left-radius: 0;
    background: color-mix(in srgb, var(--primary-color) 10%, var(--ui-surface-panel));
    box-shadow: inset 3px 0 var(--gt-color-primary);

    small {
      height: 0;
      margin-top: 0;
      opacity: 0;
    }

    svg {
      transform: rotate(180deg);
      color: var(--gt-color-primary);
    }
  }
}

.settings-block__reveal {
  height: auto;
}

.group-reveal-enter-active,
.group-reveal-leave-active {
  overflow: clip;
  transition:
    height var(--ui-motion-duration-slow) var(--ui-motion-ease-standard),
    opacity var(--ui-motion-duration-base) var(--ui-motion-ease-standard);
}

.group-reveal-enter-from,
.group-reveal-leave-to {
  height: 0;
  opacity: 0;
}

.settings-block__body {
  padding: 4px 12px 8px;
  container: settings-group / inline-size;

  &--plugin {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 16px;
  }
}
</style>
