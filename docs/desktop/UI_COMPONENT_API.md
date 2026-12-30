# Shared UI Component API

> Generated from ui-core source and public style contracts. Run `pnpm --dir packages/ui-core run docs:api` after public API changes.

Complex properties are JavaScript properties, not JSON HTML attributes. Vue plugin/React bindings expose `Gt*` and `onGt*` events. Desktop `Ui*` adapters keep legacy `modelValue` and Vue events.

Parts rendered in a body portal cannot be styled with `host::part(...)`. Use the documented variables on the host; the shared overlay stylesheet receives them. Tree parts are forwarded with `exportparts`.

## gt-action-confirm

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `label` | `inferred` | `'长按确认'` |  |
| Prop | `holdMs` | `inferred` | `900` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Event | `gt-confirm` | `EventEmitter<void>` | `—` |  |

Slots: none.

Parts: `button`, `fill`.

Variables: `--gt-motion-accent`, `--gt-motion-press`.

## gt-activity-wave

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `samples` | `number[]` | `[]` |  |
| Prop | `label` | `inferred` | `'活动强度'` |  |

Slots: none.

Parts: `wave`, `bar`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`, `--gt-activity-wave-height`.

## gt-animated-number

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `0` |  |
| Prop | `precision` | `inferred` | `0` |  |
| Prop | `suffix` | `inferred` | `''` |  |

Slots: none.

Parts: `value`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-animated-timeline

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `steps` | `string[]` | `[]` |  |
| Prop | `current` | `inferred` | `0` |  |
| Prop | `failed` | `inferred` | `false` |  |

Slots: none.

Parts: `track`, `step`, `marker`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-button

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `variant` | `'primary' \| 'secondary' \| 'ghost' \| 'danger'` | `'secondary'` |  |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `active` | `inferred` | `false` |  |
| Prop | `block` | `inferred` | `false` |  |
| Prop | `type` | `'button' \| 'submit' \| 'reset'` | `'button'` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Prop | `ariaCurrent` | `inferred` | `''` | `aria-current` |
| Prop | `ariaPressed` | `inferred` | `''` | `aria-pressed` |
| Event | `gt-click` | `EventEmitter<GtButtonClickDetail>` | `—` |  |

Slots: `prefix`, `default`, `suffix`.

Parts: `base`, `icon`, `label`.

Variables: `--gt-button-background`, `--gt-button-border-color`, `--gt-button-color`, `--gt-button-shadow`, `--gt-button-justify-content`, `--gt-button-label-flex`.

## gt-card

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `variant` | `'default' \| 'muted' \| 'elevated'` | `'default'` |  |
| Prop | `padding` | `'none' \| 'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `radius` | `'none' \| 'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `hoverable` | `inferred` | `false` |  |
| Prop | `interactive` | `inferred` | `false` |  |
| Prop | `bordered` | `inferred` | `true` |  |

Slots: `header`, `default`, `footer`.

Parts: `base`, `header`, `body`, `footer`.

Variables: `--gt-card-background`, `--gt-card-border-color`, `--gt-card-shadow`.

## gt-checkbox

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `checked` | `inferred` | `false` |  |
| Prop | `indeterminate` | `inferred` | `false` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `size` | `'sm' \| 'md'` | `'md'` |  |
| Prop | `label` | `inferred` | `''` |  |
| Prop | `name` | `inferred` | `''` |  |
| Prop | `value` | `inferred` | `''` |  |
| Event | `gt-change` | `EventEmitter<GtCheckedChangeDetail>` | `—` |  |

Slots: `default`.

Parts: `base`, `control`, `label`.

Variables: `--gt-checkbox-accent-color`.

## gt-color-picker

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `''` |  |
| Prop | `swatches` | `string[]` | `[]` |  |
| Prop | `label` | `inferred` | `''` |  |
| Prop | `ariaLabel` | `inferred` | `''` |  |
| Prop | `placeholder` | `inferred` | `'#ffffff'` |  |
| Prop | `allowTransparent` | `inferred` | `false` |  |
| Prop | `allowEmpty` | `inferred` | `false` |  |
| Prop | `showInput` | `inferred` | `true` |  |
| Prop | `size` | `'sm' \| 'md'` | `'sm'` |  |
| Event | `gt-change` | `EventEmitter<GtColorChangeDetail>` | `—` |  |

Slots: none.

Parts: `base`, `label`, `body`, `swatches`, `swatch`, `custom`, `native`, `input`, `eyedropper`, `reset`.

Variables: `--gt-color-picker-swatch`.

## gt-command-palette

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `items` | `{ id: string; label: string; keywords?: string }[]` | `[]` |  |
| Prop | `placeholder` | `inferred` | `'搜索命令'` |  |
| Event | `gt-activate` | `EventEmitter<{ id: string }>` | `—` |  |
| Event | `gt-close` | `EventEmitter<void>` | `—` |  |

Slots: none.

Parts: `panel`, `search`, `list`, `indicator`, `command`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-compare-slider

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `50` |  |
| Prop | `label` | `inferred` | `'对比位置'` |  |
| Event | `gt-change` | `EventEmitter<{ value: number }>` | `—` |  |

Slots: `after`, `before`.

Parts: `frame`, `after`, `before`, `divider`, `range`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`, `--gt-compare-slider-ratio`.

## gt-completion-burst

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `count` | `inferred` | `16` |  |
| Prop | `label` | `inferred` | `'已完成'` |  |
| Method | `celebrate` | `inferred` | `—` |  |

Slots: `default`.

Parts: `base`, `message`, `spark`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-date-picker

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `''` |  |
| Prop | `placeholder` | `inferred` | `'选择日期'` |  |
| Prop | `clearable` | `inferred` | `true` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `min` | `inferred` | `''` |  |
| Prop | `max` | `inferred` | `''` |  |
| Prop | `closeOnOutside` | `inferred` | `true` | `close-on-outside` |
| Event | `gt-change` | `EventEmitter<GtDateChangeDetail>` | `—` |  |
| Event | `gt-clear` | `EventEmitter<void>` | `—` |  |

Slots: none.

Parts: `base`, `trigger`, `icon`, `label`, `clear`, `calendar`, `nav`, `nav-prev`, `nav-title`, `nav-next`, `weekdays`, `grid`, `day`.

Variables: `--ui-control-height-md`, `--ui-input-border`, `--ui-input-bg`, `--ui-input-focus-border`, `--ui-menu-shadow`.

## gt-date-time-picker

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `string \| number \| undefined` | `—` |  |
| Prop | `placeholder` | `inferred` | `'选择日期和时间'` |  |
| Prop | `datePlaceholder` | `inferred` | `'日期'` |  |
| Prop | `timePlaceholder` | `inferred` | `'时间'` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `mode` | `GtDateTimeMode` | `'datetime'` |  |
| Prop | `valueFormat` | `GtDateTimeValueFormat` | `—` |  |
| Prop | `valueType` | `'string' \| 'timestamp'` | `—` |  |
| Prop | `minuteStep` | `inferred` | `5` |  |
| Prop | `clearable` | `inferred` | `true` |  |
| Prop | `closeOnOutside` | `inferred` | `true` | `close-on-outside` |
| Event | `gt-change` | `EventEmitter<GtDateTimeChangeDetail>` | `—` |  |

Slots: none.

Parts: `base`.

Variables: `--ui-control-height-md`, `--ui-input-border`, `--ui-input-bg`, `--ui-input-focus-border`.

## gt-dialog

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `open` | `inferred` | `false` |  |
| Prop | `modal` | `inferred` | `true` |  |
| Prop | `closeOnMask` | `inferred` | `true` | `close-on-mask` |
| Prop | `closeOnEsc` | `inferred` | `true` | `close-on-esc` |
| Prop | `persistent` | `inferred` | `false` |  |
| Prop | `ariaLabel` | `inferred` | `'Dialog'` | `aria-label` |
| Event | `gt-open-change` | `EventEmitter<GtOpenChangeDetail>` | `—` |  |

Slots: `default`.

Parts: `base`, `layer`, `mask`, `panel`, `header`, `body`, `footer`.

Portal parts: `layer`, `mask`, `panel`, `header`, `body`, `footer`.

Variables: `--gt-dialog-width`, `--gt-dialog-border-color`, `--gt-dialog-background`, `--gt-dialog-shadow`, `--gt-dialog-radius`, `--gt-dialog-header-background`, `--gt-dialog-footer-background`, `--gt-dialog-header-border`, `--gt-dialog-footer-border`, `--gt-dialog-overlay`, `--gt-dialog-backdrop-filter`, `--gt-overlay-z-index`.

## gt-disclosure

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `heading` | `inferred` | `''` | `title` |
| Prop | `open` | `inferred` | `false` |  |
| Event | `gt-open-change` | `EventEmitter<GtDisclosureChangeDetail>` | `—` |  |

Slots: `default`.

Parts: `base`, `summary`, `body`.

Variables: `--gt-font-family`, `--gt-color-border`, `--gt-radius-sm`, `--gt-color-surface-muted`, `--gt-color-text-muted`, `--gt-color-text`, `--gt-focus-ring`.

## gt-drawer

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `open` | `inferred` | `false` |  |
| Prop | `position` | `'left' \| 'right'` | `'right'` |  |
| Prop | `width` | `inferred` | `'400px'` |  |
| Prop | `overlay` | `inferred` | `true` |  |
| Prop | `closeOnMask` | `inferred` | `true` | `close-on-mask` |
| Prop | `closeOnEsc` | `inferred` | `true` | `close-on-esc` |
| Prop | `persistent` | `inferred` | `false` |  |
| Prop | `ariaLabel` | `inferred` | `'Drawer'` | `aria-label` |
| Event | `gt-open-change` | `EventEmitter<GtOpenChangeDetail>` | `—` |  |
| Event | `gt-after-close` | `EventEmitter<void>` | `—` |  |

Slots: `default`.

Parts: `base`, `layer`, `mask`, `panel`, `header`, `body`, `footer`.

Portal parts: `layer`, `mask`, `panel`, `header`, `body`, `footer`.

Variables: `--gt-drawer-width`, `--gt-overlay-z-index`.

## gt-empty-state

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `description` | `inferred` | `''` |  |
| Prop | `compact` | `inferred` | `false` |  |

Slots: `icon`, `actions`, `default`.

Parts: `base`, `icon`, `title`, `description`, `actions`.

Variables: `--gt-empty-state-color`.

## gt-expandable-card

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `expanded` | `inferred` | `false` |  |
| Prop | `heading` | `inferred` | `'详情'` |  |
| Event | `gt-expanded-change` | `EventEmitter<{ expanded: boolean }>` | `—` |  |

Slots: `heading`, `default`.

Parts: `card`, `trigger`, `body`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-field

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `label` | `inferred` | `''` |  |
| Prop | `hint` | `inferred` | `''` |  |
| Prop | `error` | `inferred` | `''` |  |
| Prop | `required` | `inferred` | `false` |  |
| Prop | `htmlFor` | `inferred` | `''` | `for` |
| Prop | `layout` | `'horizontal' \| 'vertical'` | `'vertical'` |  |

Slots: `label`, `default`, `error`, `hint`.

Parts: `base`, `label`, `required`, `body`, `meta`, `hint`, `error`.

Variables: `--gt-field-label-color`, `--gt-field-hint-color`, `--gt-field-error-color`.

## gt-file-icon

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `name` | `inferred` | `''` |  |
| Prop | `isDir` | `inferred` | `false` | `is-dir` |

Slots: none.

Parts: `base`, `icon`.

Variables: `--ui-file-icon-glyph-x`, `--ui-file-icon-glyph-y`.

## gt-file-input

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `accept` | `inferred` | `''` |  |
| Prop | `multiple` | `inferred` | `false` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Event | `gt-change` | `EventEmitter<GtFileChangeDetail>` | `—` |  |
| Method | `open` | `Promise<void>` | `—` |  |
| Method | `clear` | `Promise<void>` | `—` |  |
| Method | `files` | `Promise<FileList \| null>` | `—` |  |
| Method | `getInput` | `Promise<HTMLInputElement \| null>` | `—` |  |

Slots: none.

Parts: `control`.

Variables: .

## gt-font-picker

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `''` |  |
| Prop | `options` | `GtFontOption[]` | `[]` |  |
| Event | `gt-change` | `EventEmitter<GtFontChangeDetail>` | `—` |  |

Slots: none.

Parts: `base`, `control`, `panel`, `option`, `hint`.

Variables: .

## gt-icon-button

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `variant` | `'primary' \| 'secondary' \| 'ghost' \| 'danger'` | `'ghost'` |  |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `shape` | `'square' \| 'circle'` | `'square'` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `active` | `inferred` | `false` |  |
| Prop | `label` | `inferred` | `''` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Prop | `ariaPressed` | `inferred` | `''` | `aria-pressed` |
| Prop | `type` | `'button' \| 'submit' \| 'reset'` | `'button'` |  |
| Event | `gt-click` | `EventEmitter<GtIconButtonClickDetail>` | `—` |  |

Slots: `default`.

Parts: `base`, `icon`, `label`.

Variables: `--gt-icon-button-size`, `--gt-icon-button-background`, `--gt-icon-button-border-color`, `--gt-icon-button-color`.

## gt-input

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `''` |  |
| Prop | `type` | `inferred` | `'text'` |  |
| Prop | `placeholder` | `inferred` | `''` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `readOnly` | `inferred` | `false` | `readonly` |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `spellCheck` | `boolean \| 'true' \| 'false'` | `—` | `spellcheck` |
| Prop | `autoCorrect` | `string` | `—` | `autocorrect` |
| Prop | `autocapitalize` | `inferred` | `''` |  |
| Prop | `list` | `string` | `—` |  |
| Prop | `min` | `string` | `—` |  |
| Prop | `max` | `string` | `—` |  |
| Prop | `step` | `inferred` | `'1'` |  |
| Event | `gt-input` | `EventEmitter<GtValueChangeDetail>` | `—` |  |
| Event | `gt-change` | `EventEmitter<GtValueChangeDetail>` | `—` |  |

Slots: `prefix`, `suffix`.

Parts: `base`, `control`, `prefix`, `suffix`, `stepper`.

Variables: `--gt-input-background`, `--gt-input-border-color`, `--gt-input-color`.

## gt-link

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `href` | `inferred` | `''` |  |
| Prop | `target` | `inferred` | `''` |  |
| Prop | `rel` | `inferred` | `''` |  |

Slots: `default`.

Parts: `base`.

Variables: .

## gt-liquid-progress

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `0` |  |
| Prop | `label` | `inferred` | `'容量'` |  |

Slots: none.

Parts: `vessel`, `water`, `label`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`, `--gt-liquid-progress-size`.

## gt-magnetic-dock

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `items` | `{ id: string; label: string; icon?: string }[]` | `[]` |  |
| Prop | `label` | `inferred` | `'快捷工具'` |  |
| Event | `gt-activate` | `EventEmitter<{ id: string }>` | `—` |  |

Slots: none.

Parts: `dock`, `item`, `icon`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-menu

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `visible` | `inferred` | `false` |  |
| Prop | `x` | `inferred` | `0` |  |
| Prop | `y` | `inferred` | `0` |  |
| Prop | `closeOnClickOutside` | `inferred` | `true` | `close-on-click-outside` |
| Prop | `outsideIgnoreSelector` | `string \| string[]` | `''` | `outside-ignore-selector` |
| Prop | `maxHeight` | `inferred` | `''` |  |
| Event | `gt-close` | `EventEmitter<GtMenuCloseDetail>` | `—` |  |

Slots: `default`.

Parts: `panel`.

Variables: .

## gt-menu-divider

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |

Slots: none.

Parts: `base`.

Variables: `--gt-color-border`.

## gt-menu-item

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `danger` | `inferred` | `false` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Event | `gt-click` | `EventEmitter<GtMenuItemClickDetail>` | `—` |  |

Slots: `icon`, `default`, `suffix`, `submenu`.

Parts: `base`, `icon`, `label`, `suffix`, `arrow`.

Variables: `--gt-font-family`, `--gt-radius-xs`, `--gt-color-text`, `--gt-color-surface-muted`, `--gt-color-danger`.

## gt-morph-icon

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `shape` | `'play' \| 'pause' \| 'check' \| 'close' \| 'plus'` | `'play'` |  |
| Prop | `label` | `inferred` | `''` |  |

Slots: none.

Parts: `icon`, `stroke`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`, `--gt-morph-icon-size`.

## gt-panel-header

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `heading` | `inferred` | `''` |  |
| Prop | `subtitle` | `inferred` | `''` |  |

Slots: `actions`.

Parts: `base`, `text`, `title`, `subtitle`, `actions`.

Variables: .

## gt-popup-surface

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `modelValue` | `inferred` | `false` |  |
| Prop | `variant` | `GtPopupVariant` | `'dialog'` |  |
| Prop | `placement` | `GtPopupPlacement` | `'center'` |  |
| Prop | `teleported` | `inferred` | `true` |  |
| Prop | `teleportTo` | `inferred` | `'body'` | `teleport-to` |
| Prop | `fixed` | `inferred` | `true` |  |
| Prop | `overlay` | `inferred` | `true` |  |
| Prop | `width` | `string \| number` | `''` |  |
| Prop | `maxWidth` | `string \| number` | `''` | `max-width` |
| Prop | `height` | `string \| number` | `''` |  |
| Prop | `maxHeight` | `string \| number` | `''` | `max-height` |
| Prop | `zIndex` | `string \| number` | `'var(--ui-z-toast)'` | `z-index` |
| Prop | `closeOnMask` | `inferred` | `true` | `close-on-mask` |
| Prop | `closeOnOutside` | `inferred` | `true` | `close-on-outside` |
| Prop | `closeOnEsc` | `inferred` | `true` | `close-on-esc` |
| Prop | `persistent` | `inferred` | `false` |  |
| Prop | `role` | `inferred` | `'dialog'` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Prop | `ariaLabelledby` | `inferred` | `''` | `aria-labelledby` |
| Prop | `panelClass` | `string \| string[] \| Record<string, boolean>` | `''` | `panel-class` |
| Prop | `overlayClass` | `string \| string[] \| Record<string, boolean>` | `''` | `overlay-class` |
| Prop | `panelStyle` | `string \| Record<string, string \| number>` | `''` | `panel-style` |
| Event | `gt-open-change` | `EventEmitter<GtPopupOpenChangeDetail>` | `—` |  |
| Event | `gt-open` | `EventEmitter<void>` | `—` |  |
| Event | `gt-close` | `EventEmitter<void>` | `—` |  |
| Event | `gt-mask-click` | `EventEmitter<void>` | `—` |  |
| Event | `gt-outside-click` | `EventEmitter<void>` | `—` |  |

Slots: `default`.

Parts: `panel`.

Variables: .

## gt-progress-ring

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `0` |  |
| Prop | `label` | `inferred` | `'任务进度'` |  |
| Prop | `failed` | `inferred` | `false` |  |

Slots: none.

Parts: `base`, `arc`, `label`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`, `--gt-progress-ring-size`.

## gt-radial-menu

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `label` | `inferred` | `'工具'` |  |
| Prop | `items` | `{ id: string; label: string; icon?: string }[]` | `[]` |  |
| Prop | `open` | `inferred` | `false` |  |
| Event | `gt-activate` | `EventEmitter<{ id: string }>` | `—` |  |

Slots: none.

Parts: `stage`, `trigger`, `item`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-radio

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `checked` | `inferred` | `false` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `size` | `'sm' \| 'md'` | `'md'` |  |
| Prop | `label` | `inferred` | `''` |  |
| Prop | `name` | `inferred` | `''` |  |
| Prop | `value` | `inferred` | `''` |  |
| Event | `gt-change` | `EventEmitter<GtRadioChangeDetail>` | `—` |  |

Slots: `default`.

Parts: `base`, `control`, `label`.

Variables: `--gt-radio-accent-color`.

## gt-range

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `0` |  |
| Prop | `min` | `inferred` | `0` |  |
| Prop | `max` | `inferred` | `100` |  |
| Prop | `step` | `inferred` | `1` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Event | `gt-change` | `EventEmitter<{ value: number; }>` | `—` |  |

Slots: none.

Parts: `base`, `track`, `fill`, `input`, `thumb`.

Variables: `--gt-font-family`, `--gt-range-track-background`, `--gt-color-border`, `--gt-range-progress`, `--gt-range-fill-background`, `--gt-color-primary`, `--gt-range-thumb-size`, `--gt-range-thumb-border-color`, `--gt-color-surface`, `--gt-range-thumb-background`, `--gt-range-thumb-shadow`, `--gt-focus-ring`.

## gt-reorder-list

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `items` | `{ id: string; label: string }[]` | `[]` |  |
| Prop | `label` | `inferred` | `'调整顺序'` |  |
| Event | `gt-reorder` | `EventEmitter<{ id: string; from: number; to: number; order: string[]; }>` | `—` |  |

Slots: none.

Parts: `list`, `row`, `handle`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-scrollbar

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `x` | `inferred` | `true` |  |
| Prop | `y` | `inferred` | `true` |  |
| Prop | `showOnHover` | `inferred` | `true` | `show-on-hover` |
| Prop | `thumbColor` | `inferred` | `''` | `thumb-color` |
| Prop | `thumbHoverColor` | `inferred` | `''` | `thumb-hover-color` |
| Prop | `trackColor` | `inferred` | `''` | `track-color` |
| Prop | `alwaysVisible` | `inferred` | `false` | `always-visible` |
| Prop | `smoothWheel` | `inferred` | `false` | `smooth-wheel` |
| Prop | `size` | `inferred` | `0` |  |
| Event | `gt-scroll` | `EventEmitter<Event>` | `—` |  |
| Method | `refresh` | `Promise<void>` | `—` |  |
| Method | `updateScrollableState` | `Promise<void>` | `—` |  |
| Method | `scrollByPosition` | `Promise<void>` | `—` |  |
| Method | `scrollToPosition` | `Promise<void>` | `—` |  |

Slots: `default`.

Parts: `content`, `viewport`, `rail-x`, `rail-y`, `thumb-x`, `thumb-y`.

Variables: `--gt-scrollbar-track`, `--gt-color-border`, `--gt-scrollbar-size`, `--gt-scrollbar-thumb`, `--gt-color-primary`.

## gt-select

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `string \| number` | `''` |  |
| Prop | `options` | `GtSelectOption[]` | `[]` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `placeholder` | `inferred` | `'请选择…'` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Prop | `animation` | `'fade' \| 'slide' \| 'scale' \| 'slideScale'` | `'slideScale'` |  |
| Prop | `closeOnOutside` | `inferred` | `true` | `close-on-outside` |
| Event | `gt-change` | `EventEmitter<GtSelectChangeDetail>` | `—` |  |
| Event | `gt-focus` | `EventEmitter<void>` | `—` |  |
| Event | `gt-blur` | `EventEmitter<void>` | `—` |  |
| Method | `closeOptions` | `Promise<void>` | `—` |  |

Slots: `prefix`, `suffix`.

Parts: `panel`, `body`, `option`, `base`, `trigger`, `prefix`, `label`, `suffix`, `arrow`.

Variables: `--gt-font-family`, `--gt-control-height-md`, `--gt-color-border`, `--gt-radius-sm`, `--gt-color-surface`, `--gt-color-text`, `--gt-motion-normal`, `--gt-motion-ease`, `--gt-control-height-sm`, `--gt-control-height-lg`, `--gt-color-primary`, `--gt-focus-ring`, `--gt-color-surface-muted`, `--gt-color-text-muted`, `--gt-color-text-subtle`.

## gt-setting-row

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `label` | `inferred` | `''` |  |
| Prop | `hint` | `inferred` | `''` |  |
| Prop | `value` | `string \| number` | `''` |  |
| Prop | `bordered` | `inferred` | `true` |  |

Slots: `label`, `hint`, `value`, `default`.

Parts: `base`, `main`, `label`, `hint`, `value`, `control`.

Variables: .

## gt-shared-layout

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Method | `capture` | `inferred` | `—` |  |
| Method | `play` | `inferred` | `—` |  |

Slots: `default`.

Parts: `stage`.

Variables: `--gt-motion-duration`, `--gt-motion-curve`.

## gt-skeleton-morph

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `loading` | `inferred` | `false` |  |
| Prop | `lines` | `inferred` | `3` |  |

Slots: `default`.

Parts: `base`, `content`, `placeholder`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-slider-field

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `0` |  |
| Prop | `min` | `inferred` | `0` |  |
| Prop | `max` | `inferred` | `100` |  |
| Prop | `step` | `inferred` | `1` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `label` | `inferred` | `''` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Prop | `valueText` | `inferred` | `''` | `value-text` |
| Prop | `unit` | `inferred` | `''` |  |
| Event | `gt-change` | `EventEmitter<GtSliderFieldChangeDetail>` | `—` |  |

Slots: `label`, `value`.

Parts: `base`, `label`, `control`, `value`, `track`, `fill`, `input`, `thumb`.

Variables: `--gt-color-text`, `--gt-font-family`, `--gt-radius-xs`, `--gt-color-surface`, `--gt-color-text-muted`.

## gt-spotlight

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |

Slots: `default`.

Parts: `surface`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`, `--gt-spotlight-radius`.

## gt-state-card

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `state` | `'loading' \| 'empty' \| 'error' \| 'info'` | `'info'` |  |
| Prop | `description` | `inferred` | `''` |  |
| Prop | `compact` | `inferred` | `false` |  |

Slots: `icon`, `actions`.

Parts: `base`, `icon`, `label`, `title`, `description`, `actions`.

Variables: `--gt-state-card-background`, `--gt-state-card-border-color`, `--gt-state-card-min-width`, `--gt-state-card-compact-min-width`, `--gt-state-card-gap`, `--gt-state-card-padding`, `--gt-state-card-compact-padding-inline`, `--gt-state-card-radius`, `--gt-state-card-shadow`, `--gt-state-card-title-color`, `--gt-state-card-title-font-weight`, `--gt-state-card-error-title-color`, `--gt-state-card-description-color`, `--gt-state-card-description-max-width`, `--gt-state-card-eyebrow-color`, `--gt-state-card-actions-gap`.

## gt-status-beacon

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `status` | `'online' \| 'connecting' \| 'offline' \| 'error'` | `'offline'` |  |
| Prop | `label` | `inferred` | `''` |  |

Slots: none.

Parts: `base`, `dot`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-stream-text

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `text` | `inferred` | `''` |  |
| Prop | `streaming` | `inferred` | `false` |  |
| Prop | `follow` | `inferred` | `true` |  |
| Prop | `label` | `inferred` | `'输出'` |  |

Slots: none.

Parts: `viewport`, `caret`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`, `--gt-stream-text-height`.

## gt-suggest-input

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `''` |  |
| Prop | `suggestions` | `string[]` | `[]` |  |
| Prop | `placeholder` | `inferred` | `''` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `spellCheck` | `boolean \| 'true' \| 'false'` | `—` | `spellcheck` |
| Prop | `autoCorrect` | `string` | `—` | `autocorrect` |
| Prop | `autocapitalize` | `inferred` | `''` |  |
| Event | `gt-input` | `EventEmitter<GtSuggestValueDetail>` | `—` |  |
| Event | `gt-select` | `EventEmitter<GtSuggestValueDetail>` | `—` |  |
| Event | `gt-enter` | `EventEmitter<GtSuggestValueDetail>` | `—` |  |
| Event | `gt-focus` | `EventEmitter<void>` | `—` |  |
| Event | `gt-blur` | `EventEmitter<void>` | `—` |  |

Slots: none.

Parts: `base`, `control`, `panel`, `option`.

Variables: .

## gt-switch

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `checked` | `inferred` | `false` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `size` | `'sm' \| 'md'` | `'md'` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Event | `gt-change` | `EventEmitter<GtSwitchChangeDetail>` | `—` |  |

Slots: none.

Parts: `base`, `control`.

Variables: `--gt-switch-background`, `--gt-switch-thumb-background`, `--gt-switch-size`.

## gt-tabs

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `''` |  |
| Prop | `items` | `GtTabItem[]` | `[]` |  |
| Prop | `variant` | `'line' \| 'segmented' \| 'scrollable'` | `'line'` |  |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `stretch` | `inferred` | `false` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Event | `gt-change` | `EventEmitter<GtTabChangeDetail>` | `—` |  |

Slots: none.

Parts: `base`, `tab`, `selected-tab`, `indicator`, `viewport`, `scroll-button`.

Variables: `--gt-tabs-indicator-color`.

## gt-tag-chip

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `label` | `inferred` | `''` |  |
| Prop | `color` | `inferred` | `'var(--primary-color, var(--gt-color-primary))'` |  |
| Prop | `subtle` | `inferred` | `false` |  |
| Prop | `removable` | `inferred` | `false` |  |
| Event | `gt-remove` | `EventEmitter<void>` | `—` |  |

Slots: none.

Parts: `base`, `dot`, `label`, `remove`.

Variables: `--tag-chip-color`.

## gt-textarea

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `''` |  |
| Prop | `placeholder` | `inferred` | `''` |  |
| Prop | `ariaLabel` | `inferred` | `''` | `aria-label` |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `readOnly` | `inferred` | `false` | `readonly` |
| Prop | `rows` | `number` | `—` |  |
| Prop | `spellCheck` | `boolean \| 'true' \| 'false'` | `—` | `spellcheck` |
| Prop | `autoCorrect` | `string` | `—` | `autocorrect` |
| Prop | `autocapitalize` | `inferred` | `''` |  |
| Prop | `maxLength` | `number` | `—` | `maxlength` |
| Prop | `resize` | `'none' \| 'both' \| 'horizontal' \| 'vertical'` | `'vertical'` |  |
| Event | `gt-input` | `EventEmitter<GtValueChangeDetail>` | `—` |  |
| Event | `gt-change` | `EventEmitter<GtValueChangeDetail>` | `—` |  |

Slots: none.

Parts: `base`, `control`.

Variables: `--gt-textarea-background`, `--gt-textarea-border-color`, `--gt-textarea-color`.

## gt-time-picker

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `value` | `inferred` | `''` |  |
| Prop | `placeholder` | `inferred` | `'选择时间'` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |  |
| Prop | `minuteStep` | `inferred` | `5` |  |
| Prop | `closeOnOutside` | `inferred` | `true` | `close-on-outside` |
| Event | `gt-change` | `EventEmitter<GtTimeChangeDetail>` | `—` |  |

Slots: none.

Parts: `base`, `trigger`, `icon`, `label`, `arrow`, `columns`, `column`, `column-header`, `list`, `item`, `separator`, `footer-actions`, `now`, `confirm`.

Variables: `--ui-control-height-md`, `--ui-input-border`, `--ui-input-bg`, `--ui-input-focus-border`, `--ui-menu-shadow`.

## gt-toast-stack

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `items` | `{ id: string; message: string; undoLabel?: string }[]` | `[]` |  |
| Prop | `expanded` | `inferred` | `false` |  |
| Event | `gt-dismiss` | `EventEmitter<{ id: string; undo: boolean }>` | `—` |  |

Slots: none.

Parts: `stack`, `toggle`, `toast`.

Variables: `--gt-motion-accent`, `--gt-motion-duration`, `--gt-motion-curve`.

## gt-toolbar

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `density` | `'compact' \| 'normal'` | `'normal'` |  |
| Prop | `wrap` | `inferred` | `false` |  |
| Prop | `align` | `'start' \| 'center' \| 'end' \| 'between'` | `'start'` |  |

Slots: `leading`, `default`, `trailing`.

Parts: `base`, `leading`, `main`, `trailing`.

Variables: .

## gt-tooltip

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `open` | `inferred` | `false` |  |
| Prop | `content` | `inferred` | `''` |  |
| Prop | `placement` | `OverlayPlacement` | `'top'` |  |
| Prop | `delay` | `inferred` | `300` |  |
| Prop | `disabled` | `inferred` | `false` |  |
| Prop | `anchor` | `HTMLElement` | `—` |  |

Slots: `default`.

Parts: `base`, `layer`, `panel`.

Variables: `--gt-tooltip-background`, `--gt-tooltip-color`, `--gt-tooltip-z-index`.

## gt-transfer-box

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `items` | `GtTransferBoxItem[]` | `[]` |  |
| Prop | `modelValue` | `string[]` | `[]` |  |
| Prop | `sourceTitle` | `inferred` | `'可选项'` |  |
| Prop | `targetTitle` | `inferred` | `'已选择'` |  |
| Prop | `sourceEmptyText` | `inferred` | `'暂无可选项'` |  |
| Prop | `targetEmptyText` | `inferred` | `'暂无选择项'` |  |
| Event | `gt-change` | `EventEmitter<{ value: string[]; }>` | `—` |  |

Slots: none.

Parts: `base`, `panel`, `source-panel`, `target-panel`, `panel-head`, `source-head`, `target-head`, `list`, `source-list`, `target-list`, `list-inner`, `source-list-inner`, `target-list-inner`, `item`, `source-item`, `target-item`, `item-main`, `item-label`, `item-description`, `pill`, `empty`, `source-empty`, `target-empty`, `actions`, `add`, `add-all`, `remove`, `remove-all`, `order`, `inline-actions`, `move-up`, `move-down`, `remove-item`.

Variables: `--gt-transfer-actions-width`, `--gt-transfer-list-height`, `--gt-transfer-item-height`.

## gt-tree

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `nodes` | `GtTreeNodeData[]` | `[]` |  |
| Prop | `selectedId` | `inferred` | `''` |  |
| Prop | `expandedIds` | `string[]` | `[]` |  |
| Prop | `emptyText` | `inferred` | `'暂无内容'` |  |
| Prop | `indentSize` | `inferred` | `16` |  |
| Event | `gt-expanded-change` | `EventEmitter<{ value: string[] }>` | `—` |  |
| Event | `gt-drop` | `EventEmitter<GtTreeDropDetail>` | `—` |  |
| Event | `gt-select` | `EventEmitter<GtTreeNodeDetail>` | `—` |  |
| Event | `gt-activate` | `EventEmitter<GtTreeNodeDetail>` | `—` |  |
| Event | `gt-contextmenu` | `EventEmitter<GtTreeEventDetail>` | `—` |  |
| Method | `refresh` | `Promise<void>` | `—` |  |

Slots: none.

Parts: `base`, `nodes`, `empty`, `node`, `row`, `toggle`, `toggle-icon`, `icon`, `content`, `label`, `meta`, `badge`, `children`, `children-inner`.

Dynamic parts: `node-{kind}`, `nested-node-{kind}`, `row-{kind}`.

Variables: `--gt-tree-gap`, `--gt-tree-row-gap`, `--gt-tree-row-height`, `--gt-tree-row-padding-y`, `--gt-tree-row-padding-right`, `--gt-tree-indent-start`, `--gt-tree-label-size`.

## gt-tree-node-item

| Kind | Name | Type | Default | HTML attribute override |
| --- | --- | --- | --- | --- |
| Prop | `node` | `GtTreeNodeData` | `—` |  |
| Prop | `level` | `inferred` | `0` |  |
| Prop | `indentSize` | `inferred` | `16` |  |
| Prop | `expandedIds` | `string[]` | `[]` |  |
| Prop | `selectedId` | `inferred` | `''` |  |
| Event | `gt-toggle` | `EventEmitter<GtTreeNodeDetail>` | `—` |  |
| Event | `gt-select` | `EventEmitter<GtTreeNodeDetail>` | `—` |  |
| Event | `gt-activate` | `EventEmitter<GtTreeNodeDetail>` | `—` |  |
| Event | `gt-contextmenu` | `EventEmitter<GtTreeEventDetail>` | `—` |  |
| Event | `gt-dragstart` | `EventEmitter<GtTreeNodeDetail>` | `—` |  |
| Event | `gt-dragend` | `EventEmitter<void>` | `—` |  |
| Event | `gt-node-drop` | `EventEmitter<GtTreeNodeDropDetail>` | `—` |  |
| Method | `refresh` | `Promise<void>` | `—` |  |

Slots: none.

Parts: `node`, `row`, `toggle`, `toggle-icon`, `icon`, `content`, `label`, `meta`, `badge`, `children`, `children-inner`.

Dynamic parts: `node-{kind}`, `nested-node-{kind}`, `row-{kind}`.

Variables: `--gt-tree-gap`, `--gt-tree-row-gap`, `--gt-tree-row-height`, `--gt-tree-row-padding-y`, `--gt-tree-row-padding-right`, `--gt-tree-indent-start`, `--gt-tree-label-size`.
