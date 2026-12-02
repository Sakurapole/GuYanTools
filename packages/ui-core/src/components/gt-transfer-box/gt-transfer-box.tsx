import { Component, Event, h, Host, Prop, State, type EventEmitter } from '@stencil/core';
import '../gt-button/gt-button';
import '../gt-scrollbar/gt-scrollbar';
import '../gt-tooltip/gt-tooltip';

export interface GtTransferBoxItem {
  key: string;
  label: string;
  description?: string;
  locked?: boolean;
  disabled?: boolean;
}
interface TransferDragState {
  key: string;
  origin: 'source' | 'target';
}

@Component({ tag: 'gt-transfer-box', shadow: true, styleUrl: 'gt-transfer-box.css' })
export class GtTransferBox {
  @Prop() items: GtTransferBoxItem[] = [];
  @Prop() modelValue: string[] = [];
  @Prop() sourceTitle = '可选项';
  @Prop() targetTitle = '已选择';
  @Prop() sourceEmptyText = '暂无可选项';
  @Prop() targetEmptyText = '暂无选择项';
  @Event({ eventName: 'gt-change', bubbles: true, composed: true }) change!: EventEmitter<{
    value: string[];
  }>;
  @State() private activeSourceKey = '';
  @State() private activeTargetKey = '';
  @State() private dragOverPanel: 'source' | 'target' | '' = '';
  @State() private dragOverTargetIndex: number | null = null;
  private dragState: TransferDragState | null = null;

  private get itemMap(): Map<string, GtTransferBoxItem> {
    return new Map(this.items.map((item) => [item.key, item]));
  }
  private get selectedSet(): Set<string> {
    return new Set(this.modelValue);
  }
  private get selectedItems(): GtTransferBoxItem[] {
    const map = this.itemMap;
    return this.modelValue
      .map((key) => map.get(key))
      .filter((item): item is GtTransferBoxItem => Boolean(item));
  }
  private updateValue(next: string[]): void {
    const valid = this.itemMap;
    const seen = new Set<string>();
    const value = next.filter((key) => {
      if (!valid.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    this.change.emit({ value });
  }
  private addItem(key: string): void {
    const item = this.itemMap.get(key);
    if (!item || item.disabled || this.selectedSet.has(key)) return;
    this.updateValue([...this.modelValue, key]);
    this.activeTargetKey = key;
  }
  private removeItem(key: string): void {
    if (this.itemMap.get(key)?.locked) return;
    this.updateValue(this.modelValue.filter((itemKey) => itemKey !== key));
    this.activeTargetKey = '';
  }
  private addAll = (): void => {
    const next = [...this.modelValue];
    this.items.forEach((item) => {
      if (!item.disabled && !next.includes(item.key)) next.push(item.key);
    });
    this.updateValue(next);
  };
  private removeAll = (): void => {
    const map = this.itemMap;
    this.updateValue(this.modelValue.filter((key) => map.get(key)?.locked));
    this.activeTargetKey = '';
  };
  private moveItem(key: string, direction: -1 | 1): void {
    const index = this.modelValue.indexOf(key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= this.modelValue.length) return;
    const next = [...this.modelValue];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    this.updateValue(next);
    this.activeTargetKey = key;
  }
  private clampIndex(index: number): number {
    return Math.min(Math.max(index, 0), this.modelValue.length);
  }
  private insertAt(key: string, index: number): void {
    const item = this.itemMap.get(key);
    if (!item || item.disabled || this.selectedSet.has(key)) return;
    const next = [...this.modelValue];
    next.splice(this.clampIndex(index), 0, key);
    this.updateValue(next);
    this.activeTargetKey = key;
  }
  private reorder(key: string, index: number): void {
    const current = this.modelValue.indexOf(key);
    if (current < 0) return;
    const next = [...this.modelValue];
    const [item] = next.splice(current, 1);
    const target = Math.min(Math.max(current < index ? index - 1 : index, 0), next.length);
    next.splice(target, 0, item);
    this.updateValue(next);
    this.activeTargetKey = key;
  }
  private startDrag(
    event: DragEvent,
    item: GtTransferBoxItem,
    origin: TransferDragState['origin']
  ): void {
    if (origin === 'source' && (item.disabled || this.selectedSet.has(item.key))) {
      event.preventDefault();
      return;
    }
    if (origin === 'source') this.activeSourceKey = item.key;
    else this.activeTargetKey = item.key;
    this.dragState = { key: item.key, origin };
    event.dataTransfer?.setData('text/plain', item.key);
    if (event.dataTransfer)
      event.dataTransfer.effectAllowed = origin === 'source' ? 'copyMove' : 'move';
  }
  private clearDrag = (): void => {
    this.dragState = null;
    this.dragOverPanel = '';
    this.dragOverTargetIndex = null;
  };
  disconnectedCallback(): void {
    this.clearDrag();
  }
  private canDropToSource(): boolean {
    return Boolean(
      this.dragState?.origin === 'target' && !this.itemMap.get(this.dragState.key)?.locked
    );
  }
  private canDropToTarget(): boolean {
    if (!this.dragState) return false;
    if (this.dragState.origin === 'target') return true;
    const item = this.itemMap.get(this.dragState.key);
    return Boolean(item && !item.disabled && !this.selectedSet.has(item.key));
  }
  private sourceOver = (event: DragEvent): void => {
    if (!this.canDropToSource()) return;
    event.preventDefault();
    this.dragOverPanel = 'source';
    this.dragOverTargetIndex = null;
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  };
  private sourceDrop = (event: DragEvent): void => {
    if (!this.canDropToSource() || !this.dragState) return;
    event.preventDefault();
    const key = this.dragState.key;
    this.removeItem(key);
    this.activeSourceKey = key;
    this.clearDrag();
  };
  private itemDropIndex(event: DragEvent, index: number): number {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement)) return index;
    const rect = target.getBoundingClientRect();
    return event.clientY > rect.top + rect.height / 2 ? index + 1 : index;
  }
  private targetOver(event: DragEvent, index = this.modelValue.length): void {
    if (!this.canDropToTarget()) return;
    event.preventDefault();
    this.dragOverPanel = 'target';
    this.dragOverTargetIndex = this.clampIndex(index);
    if (event.dataTransfer)
      event.dataTransfer.dropEffect = this.dragState?.origin === 'source' ? 'copy' : 'move';
  }
  private targetDrop(event: DragEvent, index = this.modelValue.length): void {
    if (!this.canDropToTarget() || !this.dragState) return;
    event.preventDefault();
    const state = this.dragState;
    if (state.origin === 'source') this.insertAt(state.key, this.clampIndex(index));
    else this.reorder(state.key, this.clampIndex(index));
    this.clearDrag();
  }
  private tooltip(item: GtTransferBoxItem): string {
    return item.description ? `${item.label}\n${item.description}` : item.label;
  }

  render() {
    const selected = this.selectedSet;
    const selectedItems = this.selectedItems;
    return (
      <Host>
        <div part="base" class="ui-transfer-box">
          <section
            part="panel source-panel"
            class={{
              'ui-transfer-box__panel': true,
              'is-drop-target': this.dragOverPanel === 'source',
            }}
            on-dragover={this.sourceOver}
            onDrop={this.sourceDrop}
          >
            <header part="panel-head source-head" class="ui-transfer-box__panel-head">
              <span>{this.sourceTitle}</span>
              <strong>{this.items.length}</strong>
            </header>
            <gt-scrollbar part="list source-list" class="ui-transfer-box__list" x y size={6}>
              <div
                part="list-inner source-list-inner"
                class="ui-transfer-box__list-inner"
                role="listbox"
                aria-label={this.sourceTitle}
              >
                {this.items.map((item) => (
                  <gt-tooltip
                    class="item-tooltip"
                    content={this.tooltip(item)}
                    placement="top"
                    key={item.key}
                  >
                    <button
                      part="item source-item"
                      type="button"
                      data-source-key={item.key}
                      role="option"
                      aria-selected={String(selected.has(item.key))}
                      class={{
                        'ui-transfer-box__item': true,
                        'is-active': this.activeSourceKey === item.key,
                        'is-selected': selected.has(item.key),
                        'is-disabled': Boolean(item.disabled),
                      }}
                      draggable={!item.disabled && !selected.has(item.key)}
                      disabled={item.disabled}
                      onClick={() => {
                        this.activeSourceKey = item.key;
                      }}
                      on-dblclick={() => this.addItem(item.key)}
                      on-dragstart={(event: DragEvent) => this.startDrag(event, item, 'source')}
                      on-dragend={this.clearDrag}
                    >
                      <span part="item-main" class="ui-transfer-box__item-main">
                        <span part="item-label" class="ui-transfer-box__item-label">
                          {item.label}
                        </span>
                        {item.description ? (
                          <span part="item-description" class="ui-transfer-box__item-desc">
                            {item.description}
                          </span>
                        ) : null}
                      </span>
                      <span
                        part="pill"
                        class={{
                          'ui-transfer-box__pill': true,
                          'ui-transfer-box__pill--muted': !selected.has(item.key),
                        }}
                      >
                        {selected.has(item.key) ? '已固定' : '可添加'}
                      </span>
                    </button>
                  </gt-tooltip>
                ))}
                {!this.items.length ? (
                  <div part="empty source-empty" class="ui-transfer-box__empty">
                    {this.sourceEmptyText}
                  </div>
                ) : null}
              </div>
            </gt-scrollbar>
          </section>
          <div part="actions" class="ui-transfer-box__actions" aria-label="移动操作">
            <gt-button
              part="add"
              data-action="add"
              size="sm"
              variant="secondary"
              disabled={
                !this.activeSourceKey ||
                selected.has(this.activeSourceKey) ||
                this.itemMap.get(this.activeSourceKey)?.disabled
              }
              onClick={() => this.addItem(this.activeSourceKey)}
            >
              添加
            </gt-button>
            <gt-button
              part="add-all"
              data-action="add-all"
              size="sm"
              variant="secondary"
              disabled={!this.items.some((item) => !item.disabled && !selected.has(item.key))}
              onClick={this.addAll}
            >
              全部添加
            </gt-button>
            <gt-button
              part="remove"
              data-action="remove"
              size="sm"
              variant="secondary"
              disabled={!this.activeTargetKey || this.itemMap.get(this.activeTargetKey)?.locked}
              onClick={() => this.removeItem(this.activeTargetKey)}
            >
              移除
            </gt-button>
            <gt-button
              part="remove-all"
              data-action="remove-all"
              size="sm"
              variant="ghost"
              disabled={!selectedItems.some((item) => !item.locked)}
              onClick={this.removeAll}
            >
              清空可选
            </gt-button>
          </div>
          <section
            part="panel target-panel"
            class={{
              'ui-transfer-box__panel': true,
              'ui-transfer-box__panel--target': true,
              'is-drop-target': this.dragOverPanel === 'target',
            }}
            on-dragover={(event: DragEvent) => this.targetOver(event)}
            onDrop={(event) => this.targetDrop(event)}
          >
            <header part="panel-head target-head" class="ui-transfer-box__panel-head">
              <span>{this.targetTitle}</span>
              <strong>{selectedItems.length}</strong>
            </header>
            <gt-scrollbar part="list target-list" class="ui-transfer-box__list" x y size={6}>
              <div
                part="list-inner target-list-inner"
                class="ui-transfer-box__list-inner"
                role="listbox"
                aria-label={this.targetTitle}
              >
                {selectedItems.map((item, index) => (
                  <gt-tooltip
                    key={item.key}
                    class="item-tooltip"
                    content={this.tooltip(item)}
                    placement="top"
                  >
                    <div
                      part="item target-item"
                      role="option"
                      tabindex={0}
                      data-key={item.key}
                      aria-selected={String(this.activeTargetKey === item.key)}
                      class={{
                        'ui-transfer-box__item': true,
                        'ui-transfer-box__item--target': true,
                        'is-active': this.activeTargetKey === item.key,
                        'is-drop-before': this.dragOverTargetIndex === index,
                        'is-drop-after':
                          this.dragOverTargetIndex === selectedItems.length &&
                          index === selectedItems.length - 1,
                      }}
                      draggable
                      onClick={() => {
                        this.activeTargetKey = item.key;
                      }}
                      on-keydown={(event: KeyboardEvent) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          this.activeTargetKey = item.key;
                        }
                      }}
                      on-dragstart={(event: DragEvent) => this.startDrag(event, item, 'target')}
                      on-dragend={this.clearDrag}
                      on-dragover={(event: DragEvent) => {
                        event.stopPropagation();
                        this.targetOver(event, this.itemDropIndex(event, index));
                      }}
                      onDrop={(event) => {
                        event.stopPropagation();
                        this.targetDrop(event, this.itemDropIndex(event, index));
                      }}
                    >
                      <span part="order" class="ui-transfer-box__order">
                        {index + 1}
                      </span>
                      <span part="item-main" class="ui-transfer-box__item-main">
                        <span part="item-label" class="ui-transfer-box__item-label">
                          {item.label}
                        </span>
                      </span>
                      {item.locked ? (
                        <span part="pill" class="ui-transfer-box__pill">
                          常驻
                        </span>
                      ) : null}
                      <span part="inline-actions" class="ui-transfer-box__inline-actions">
                        <button
                          part="move-up"
                          data-action="up"
                          type="button"
                          disabled={index === 0}
                          title="上移"
                          onClick={(event) => {
                            event.stopPropagation();
                            this.moveItem(item.key, -1);
                          }}
                        >
                          ↑
                        </button>
                        <button
                          part="move-down"
                          data-action="down"
                          type="button"
                          disabled={index === selectedItems.length - 1}
                          title="下移"
                          onClick={(event) => {
                            event.stopPropagation();
                            this.moveItem(item.key, 1);
                          }}
                        >
                          ↓
                        </button>
                        <button
                          part="remove-item"
                          data-action="remove"
                          type="button"
                          disabled={item.locked}
                          title="移除"
                          onClick={(event) => {
                            event.stopPropagation();
                            if (!item.locked) this.removeItem(item.key);
                          }}
                        >
                          ×
                        </button>
                      </span>
                    </div>
                  </gt-tooltip>
                ))}
                {!selectedItems.length ? (
                  <div part="empty target-empty" class="ui-transfer-box__empty">
                    {this.targetEmptyText}
                  </div>
                ) : null}
              </div>
            </gt-scrollbar>
          </section>
        </div>
      </Host>
    );
  }
}
