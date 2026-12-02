import {
  Component,
  Element,
  Event,
  forceUpdate,
  h,
  Host,
  Listen,
  Method,
  Prop,
  type EventEmitter,
} from '@stencil/core';
import {
  exportedTreeParts,
  type GtTreeNodeData,
  type GtTreeNodeDetail,
  type GtTreeNodeDropDetail,
  type GtTreeDropDetail,
  type GtTreeEventDetail,
} from './tree-types';
import '../gt-tree-node-item/gt-tree-node-item';

@Component({ tag: 'gt-tree', shadow: true, styleUrl: 'gt-tree.css' })
export class GtTree {
  @Element() host!: HTMLElement;
  @Prop() nodes: GtTreeNodeData[] = [];
  @Prop() selectedId = '';
  @Prop() expandedIds: string[] = [];
  @Prop() emptyText = '暂无内容';
  @Prop() indentSize = 16;
  @Event({ eventName: 'gt-expanded-change', bubbles: true, composed: true })
  expandedChange!: EventEmitter<{ value: string[] }>;
  @Event({ eventName: 'gt-drop', bubbles: true, composed: true })
  drop!: EventEmitter<GtTreeDropDetail>;
  // Nodes bubble these events unchanged; declarations also publish framework event typings.
  @Event({ eventName: 'gt-select', bubbles: true, composed: true })
  select!: EventEmitter<GtTreeNodeDetail>;
  @Event({ eventName: 'gt-activate', bubbles: true, composed: true })
  activate!: EventEmitter<GtTreeNodeDetail>;
  @Event({ eventName: 'gt-contextmenu', bubbles: true, composed: true })
  contextmenu!: EventEmitter<GtTreeEventDetail>;
  private draggedNode: GtTreeNodeData | null = null;

  @Listen('gt-toggle')
  handleToggle(event: CustomEvent<GtTreeNodeDetail>): void {
    event.stopPropagation();
    const next = new Set(this.expandedIds);
    if (next.has(event.detail.node.id)) next.delete(event.detail.node.id);
    else next.add(event.detail.node.id);
    this.expandedChange.emit({ value: [...next] });
  }

  @Listen('gt-dragstart')
  handleDragStart(event: CustomEvent<GtTreeNodeDetail>): void {
    this.draggedNode = event.detail.node;
  }

  @Listen('gt-dragend')
  handleDragEnd(): void {
    this.draggedNode = null;
  }

  @Listen('gt-node-drop')
  handleDrop(event: CustomEvent<GtTreeNodeDropDetail>): void {
    event.stopPropagation();
    if (!this.draggedNode || this.draggedNode.id === event.detail.node.id) return;
    this.drop.emit({ ...event.detail, draggedNode: this.draggedNode });
    this.draggedNode = null;
  }

  disconnectedCallback(): void {
    this.draggedNode = null;
  }

  /** Refresh in-place node mutations without copying nodes or their application metadata. */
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
    return (
      <Host>
        <div part="base" role="tree">
          {this.nodes.length ? (
            <div part="nodes">
              {this.nodes.map((node) => (
                <gt-tree-node-item
                  key={node.id}
                  node={node}
                  level={0}
                  indentSize={this.indentSize}
                  expandedIds={this.expandedIds}
                  selectedId={this.selectedId}
                  exportparts={exportedTreeParts([node])}
                />
              ))}
            </div>
          ) : (
            <div part="empty">{this.emptyText}</div>
          )}
        </div>
      </Host>
    );
  }
}
