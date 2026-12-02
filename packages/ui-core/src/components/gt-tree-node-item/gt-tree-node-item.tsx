import {
  Component,
  Element,
  Event,
  forceUpdate,
  h,
  Host,
  Method,
  Prop,
  State,
  type EventEmitter,
} from '@stencil/core';
import {
  exportedTreeParts,
  type GtTreeNodeData,
  type GtTreeNodeDetail,
  type GtTreeEventDetail,
  type GtTreeNodeDropDetail,
} from '../gt-tree/tree-types';
import '../gt-tooltip/gt-tooltip';

@Component({ tag: 'gt-tree-node-item', shadow: true, styleUrl: 'gt-tree-node-item.css' })
export class GtTreeNodeItem {
  @Element() host!: HTMLElement;
  @Prop() node!: GtTreeNodeData;
  @Prop() level = 0;
  @Prop() indentSize = 16;
  @Prop() expandedIds: string[] = [];
  @Prop() selectedId = '';
  @State() private dropPosition: GtTreeNodeDropDetail['position'] | '' = '';
  @Event({ eventName: 'gt-toggle', bubbles: true, composed: true })
  toggle!: EventEmitter<GtTreeNodeDetail>;
  @Event({ eventName: 'gt-select', bubbles: true, composed: true })
  select!: EventEmitter<GtTreeNodeDetail>;
  @Event({ eventName: 'gt-activate', bubbles: true, composed: true })
  activate!: EventEmitter<GtTreeNodeDetail>;
  @Event({ eventName: 'gt-contextmenu', bubbles: true, composed: true })
  contextmenu!: EventEmitter<GtTreeEventDetail>;
  @Event({ eventName: 'gt-dragstart', bubbles: true, composed: true })
  dragstart!: EventEmitter<GtTreeNodeDetail>;
  @Event({ eventName: 'gt-dragend', bubbles: true, composed: true }) dragend!: EventEmitter<void>;
  @Event({ eventName: 'gt-node-drop', bubbles: true, composed: true })
  drop!: EventEmitter<GtTreeNodeDropDetail>;

  private get hasChildren(): boolean {
    return Boolean(this.node.children?.length);
  }
  private get selectable(): boolean {
    return this.node.selectable ?? !this.hasChildren;
  }
  private click = (): void => {
    if (this.node.disabled) return;
    if (this.hasChildren && !this.selectable) this.toggle.emit({ node: this.node });
    else this.select.emit({ node: this.node });
  };
  private keydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    this.click();
  };
  private resolveDropPosition(event: DragEvent): GtTreeNodeDropDetail['position'] {
    const row = event.currentTarget as HTMLElement | null;
    if (!row) return 'inside';
    const rect = row.getBoundingClientRect();
    const offset = event.clientY - rect.top;
    if (offset < rect.height * 0.28) return 'before';
    if (offset > rect.height * 0.72) return 'after';
    return 'inside';
  }
  private clearDrop = (): void => {
    this.dropPosition = '';
  };
  private startDrag = (event: DragEvent): void => {
    if (this.node.disabled) {
      event.preventDefault();
      return;
    }
    event.dataTransfer?.setData('text/plain', this.node.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.dragstart.emit({ node: this.node });
  };
  private over = (event: DragEvent): void => {
    event.preventDefault();
    if (this.node.disabled) {
      this.clearDrop();
      return;
    }
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.dropPosition = this.resolveDropPosition(event);
  };
  private finishDrop = (event: DragEvent): void => {
    event.preventDefault();
    const position = this.dropPosition || this.resolveDropPosition(event);
    this.clearDrop();
    if (!this.node.disabled) this.drop.emit({ event, node: this.node, position });
  };

  @Method()
  async refresh(): Promise<void> {
    forceUpdate(this);
    await Promise.all(
      Array.from(this.host.shadowRoot?.querySelectorAll('gt-tree-node-item') ?? []).map((node) =>
        node.refresh()
      )
    );
  }

  render() {
    if (!this.node) return <Host />;
    const expanded = this.expandedIds.includes(this.node.id);
    const selected = this.selectedId === this.node.id;
    const kind = this.node.kind && /^[a-zA-Z0-9_-]+$/.test(this.node.kind) ? this.node.kind : '';
    return (
      <Host data-kind={this.node.kind} data-level={this.level}>
        <div
          part={`node${kind ? ` node-${kind}${this.level > 0 ? ` nested-node-${kind}` : ''}` : ''}`}
          class="node"
        >
          <div
            part={`row${kind ? ` row-${kind}` : ''}`}
            class={{
              row: true,
              selected,
              disabled: Boolean(this.node.disabled),
              [`drop-${this.dropPosition}`]: Boolean(this.dropPosition),
            }}
            style={{
              paddingLeft: `calc(var(--gt-tree-indent-start, 12px) + ${this.level * this.indentSize}px)`,
            }}
            role="treeitem"
            aria-level={this.level + 1}
            aria-expanded={this.hasChildren ? String(expanded) : undefined}
            aria-selected={String(selected)}
            aria-disabled={String(Boolean(this.node.disabled))}
            draggable={!this.node.disabled}
            tabindex={0}
            onClick={this.click}
            on-keydown={this.keydown}
            on-dblclick={() => {
              if (!this.node.disabled && this.selectable) this.activate.emit({ node: this.node });
            }}
            on-contextmenu={(event: MouseEvent) => {
              event.preventDefault();
              this.contextmenu.emit({ event, node: this.node });
            }}
            on-dragstart={this.startDrag}
            on-dragover={this.over}
            on-dragleave={this.clearDrop}
            onDrop={this.finishDrop}
            on-dragend={() => {
              this.clearDrop();
              this.dragend.emit();
            }}
          >
            <button
              part="toggle"
              class={{ toggle: true, expanded, hidden: !this.hasChildren }}
              type="button"
              tabindex={-1}
              aria-label={expanded ? '折叠' : '展开'}
              disabled={!this.hasChildren || this.node.disabled}
              onClick={(event) => {
                event.stopPropagation();
                if (this.hasChildren && !this.node.disabled) this.toggle.emit({ node: this.node });
              }}
            >
              <svg part="toggle-icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M5.5 3.5L10.5 8L5.5 12.5" />
              </svg>
            </button>
            {this.node.iconText ? (
              <span part="icon" class="icon">
                {this.node.iconText}
              </span>
            ) : null}
            <span part="content" class="content">
              <gt-tooltip
                class="label-tooltip"
                content={this.node.tooltip || ''}
                placement="right"
                delay={450}
                disabled={!this.node.tooltip}
              >
                <span part="label" class="label">
                  {this.node.label}
                </span>
              </gt-tooltip>
              {this.node.meta ? (
                <span part="meta" class="meta">
                  {this.node.meta}
                </span>
              ) : null}
            </span>
            {this.node.badge ? (
              <span part="badge" class="badge">
                {this.node.badge}
              </span>
            ) : null}
          </div>
          {this.hasChildren ? (
            <div
              part="children"
              class={{ children: true, expanded }}
              role="group"
              aria-hidden={String(!expanded)}
              inert={!expanded}
            >
              <div part="children-inner" class="children-inner">
                {this.node.children!.map((child) => (
                  <gt-tree-node-item
                    key={child.id}
                    node={child}
                    level={this.level + 1}
                    indentSize={this.indentSize}
                    expandedIds={this.expandedIds}
                    selectedId={this.selectedId}
                    exportparts={exportedTreeParts([child])}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </Host>
    );
  }
}
