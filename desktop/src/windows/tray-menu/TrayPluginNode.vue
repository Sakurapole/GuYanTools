<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type {
  PluginTrayControl,
  PluginTrayNode,
  PluginTrayStyle,
  PluginTrayValue,
} from '@guyantools/plugin-sdk';
import TrayLabel from './TrayLabel.vue';

const props = defineProps<{ pluginId: string; node: PluginTrayNode }>();
const emit = defineEmits<{ itemInvoked: [] }>();
const expanded = ref(false);
const fixed = computed(() => props.node.kind === 'card' && props.node.collapsible === false);
const values = ref(new Map<string, PluginTrayValue>());
const preview = ref<{ id: string; value: number }>();
const busy = ref(false);
const error = ref('');
const loaded = ref(false);
let generation = 0;

function valueFor(control: PluginTrayControl) {
  if (control.kind === 'action') return;
  return (
    values.value.get(control.id) ??
    control.value ??
    (control.kind === 'select'
      ? control.options[0].value
      : control.kind === 'slider'
        ? control.min
        : false)
  );
}

function appearance(style?: PluginTrayStyle) {
  return {
    'data-tone': style?.tone,
    'data-density': style?.density,
    style: style?.accent ? { '--tray-accent': style.accent } : undefined,
  };
}

async function execute(id: string, value?: PluginTrayValue) {
  if (busy.value) return;
  const current = generation;
  busy.value = true;
  error.value = '';
  const previous = new Map(values.value);
  preview.value = undefined;
  if (value !== undefined) values.value.set(id, value);
  try {
    if (!window.pluginHostApi) throw new Error();
    const state = await window.pluginHostApi.executeTrayCommand(props.pluginId, id, value);
    if (current !== generation) return;
    for (const [key, next] of Object.entries(state)) values.value.set(key, next);
    loaded.value = true;
    if (props.node.kind === 'item') emit('itemInvoked');
  } catch {
    if (current !== generation) return;
    values.value = previous;
    error.value = loaded.value ? '操作失败，请重试' : '读取设置失败';
  } finally {
    if (current === generation) busy.value = false;
  }
}

function load() {
  const node = props.node;
  loaded.value = node.kind !== 'card' || !node.stateCommandId;
  if (expanded.value && !loaded.value) void execute(node.id);
}

function toggle() {
  expanded.value = !expanded.value;
  if (expanded.value) load();
}

watch(
  () => props.node,
  (node) => {
    generation++;
    busy.value = false;
    error.value = '';
    values.value.clear();
    expanded.value = fixed.value || ('defaultExpanded' in node && node.defaultExpanded === true);
    load();
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  generation++;
});
</script>

<template>
  <div v-if="node.kind === 'separator'" class="tray-plugin__divider" role="separator" />
  <div
    v-else
    class="tray-plugin"
    :class="'tray-plugin--' + node.kind"
    v-bind="appearance(node.style)"
    :aria-busy="busy"
  >
    <button
      v-if="node.kind === 'item'"
      class="tray-plugin__row"
      type="button"
      :disabled="busy"
      @click="execute(node.id)"
    >
      <TrayLabel :label="node.label" :icon="node.icon" :description="node.description" />
    </button>
    <template v-else>
      <component
        :is="fixed ? 'div' : 'button'"
        class="tray-plugin__row tray-plugin__heading"
        :type="fixed ? undefined : 'button'"
        :aria-expanded="fixed ? undefined : expanded"
        :aria-disabled="busy || undefined"
        @click="!fixed && !busy && toggle()"
      >
        <TrayLabel
          :label="node.kind === 'card' ? node.title : node.label"
          :icon="node.icon"
          :description="node.description"
        />
        <svg
          v-if="!fixed"
          class="tray-plugin__chevron"
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
        >
          <path
            d="m6 3 5 5-5 5"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </component>
      <div v-if="expanded && node.kind === 'submenu'" class="tray-plugin__nested">
        <TrayPluginNode
          v-for="child in node.items"
          :key="child.id"
          :plugin-id="pluginId"
          :node="child"
          @item-invoked="emit('itemInvoked')"
        />
      </div>
      <template v-else-if="expanded && node.kind === 'card'">
        <div v-if="loaded" class="tray-plugin__controls" :data-layout="node.layout">
          <template v-for="control in node.controls" :key="control.id">
            <button
              v-if="control.kind === 'action'"
              v-bind="appearance(control.style)"
              class="tray-plugin__row"
              type="button"
              :disabled="busy"
              @click="execute(control.id)"
            >
              <TrayLabel
                :label="control.label"
                :icon="control.icon"
                :description="control.description"
              />
            </button>
            <label v-else class="tray-plugin__row" v-bind="appearance(control.style)">
              <TrayLabel
                :label="control.label"
                :icon="control.icon"
                :description="control.description"
              />
              <input
                v-if="control.kind === 'toggle'"
                type="checkbox"
                role="switch"
                :checked="valueFor(control) === true"
                :disabled="busy"
                @change="execute(control.id, ($event.target as HTMLInputElement).checked)"
              />
              <select
                v-else-if="control.kind === 'select'"
                :value="valueFor(control)"
                :disabled="busy"
                @change="execute(control.id, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="option in control.options" :key="option.value" :value="option.value">
                  {{ option.label }}
                </option>
              </select>
              <template v-else>
                <input
                  type="range"
                  :min="control.min"
                  :max="control.max"
                  :step="control.step ?? 1"
                  :value="valueFor(control)"
                  :disabled="busy"
                  @input="
                    preview = {
                      id: control.id,
                      value: ($event.target as HTMLInputElement).valueAsNumber,
                    }
                  "
                  @change="execute(control.id, ($event.target as HTMLInputElement).valueAsNumber)"
                />
                <span class="tray-plugin__value"
                  >{{ preview?.id === control.id ? preview.value : valueFor(control)
                  }}{{ control.unit }}</span
                >
              </template>
            </label>
          </template>
        </div>
        <div v-else-if="busy" class="tray-plugin__row" role="status">正在读取设置…</div>
      </template>
    </template>
    <div v-if="error && (expanded || node.kind === 'item')" class="tray-plugin__error" role="alert">
      {{ error }}
      <button v-if="!loaded" type="button" @click="load">重试</button>
    </div>
  </div>
</template>

<style scoped>
.tray-plugin {
  min-width: 0;
  color: var(--menu-item-text-color);
  border-radius: var(--ui-radius-xs);
  font-size: var(--ui-font-size-sm);
}
.tray-plugin__row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  width: 100%;
  padding: var(--tray-padding, 7px) 10px;
  min-height: 32px;
  background: transparent;
  border: none;
  border-radius: var(--ui-radius-xs);
  color: inherit;
  font: inherit;
  line-height: 1.4;
  text-align: left;
}
button.tray-plugin__row,
label.tray-plugin__row,
input,
select {
  cursor: pointer;
}
:is(button, label).tray-plugin__row:hover {
  background-color: var(--menu-item-hover-bg-color);
}
.tray-plugin__heading {
  font-weight: 600;
}
.tray-plugin__chevron {
  flex: none;
  color: var(--ui-text-secondary);
}
[aria-expanded='true'] > .tray-plugin__chevron {
  transform: rotate(90deg);
}
.tray-plugin__divider {
  height: 1px;
  margin: 4px;
  background: var(--menu-divider-color);
}
.tray-plugin__nested {
  padding-left: 8px;
  margin-left: 18px;
  border-left: 1px solid var(--menu-divider-color);
}
.tray-plugin--card {
  margin-block: 2px;
}
.tray-plugin__controls {
  padding: 2px 0 4px;
  margin: 0 2px;
  border-top: 1px solid var(--menu-divider-color);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
.tray-plugin__controls[data-layout='grid'] {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.tray-plugin__controls label {
  grid-column: 1/-1;
}
[data-density='compact'] {
  --tray-padding: 4px;
}
[data-density='comfortable'] {
  --tray-padding: 9px;
}
[data-tone='success'] {
  --tray-accent: var(--ui-success, #17865b);
}
[data-tone='warning'] {
  --tray-accent: var(--ui-warning, #bd781a);
}
[data-tone='danger'] {
  --tray-accent: var(--menu-danger-color);
}
[data-tone]:not([data-tone='neutral']) {
  background: color-mix(in srgb, var(--tray-accent, var(--gt-color-primary)) 10%, transparent);
}
input {
  accent-color: var(--tray-accent, var(--gt-color-primary));
}
input[type='checkbox'] {
  appearance: none;
  flex: none;
  width: 30px;
  height: 17px;
  padding: 3px;
  background: color-mix(in srgb, var(--ui-text-secondary) 45%, transparent);
  border-radius: var(--ui-radius-full);
}
input[type='checkbox']::before {
  display: block;
  content: '';
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: white;
  box-shadow: 0 1px 2px #0002;
}
input:checked {
  background: var(--tray-accent, var(--gt-color-primary));
}
input:checked::before {
  transform: translateX(13px);
}
select {
  max-width: 52%;
  padding: 3px 6px;
  color: inherit;
  background: var(--theme-surface);
  border: 1px solid var(--menu-divider-color);
  border-radius: var(--ui-radius-xs);
  font: inherit;
}
input[type='range'] {
  width: 36%;
  min-width: 0;
}
.tray-plugin__value {
  font-variant-numeric: tabular-nums;
  text-align: right;
  min-width: 3.5em;
}
.tray-plugin__error {
  padding: 4px 10px;
  color: var(--menu-danger-color);
}
.tray-plugin__error button {
  font: inherit;
  background: none;
  border: 0;
  margin-left: 8px;
  text-decoration: underline;
  color: inherit;
  cursor: pointer;
}
</style>
