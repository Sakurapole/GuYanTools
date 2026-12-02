import { describe, expect, it } from 'vitest';
import { getKnowledgeNodeDisplayTitle } from './knowledge_node_title';

describe('knowledge node display titles', () => {
  it('keeps imported document names including their original suffix', () => {
    expect(
      getKnowledgeNodeDisplayTitle({ nodeType: 'document', title: '设计稿.png', icon: 'image' })
    ).toBe('设计稿.png');
  });

  it('adds a stable suffix for custom knowledge pages', () => {
    expect(
      getKnowledgeNodeDisplayTitle({ nodeType: 'page', title: '架构说明', icon: 'file-type' })
    ).toBe('架构说明.md');
    expect(
      getKnowledgeNodeDisplayTitle({ nodeType: 'page', title: '工作流', icon: 'layout-template' })
    ).toBe('工作流.block');
    expect(
      getKnowledgeNodeDisplayTitle({ nodeType: 'page', title: '白板', icon: 'layout-dashboard' })
    ).toBe('白板.canvas');
  });

  it('does not duplicate an existing suffix', () => {
    expect(
      getKnowledgeNodeDisplayTitle({ nodeType: 'page', title: '说明.md', icon: 'file-type' })
    ).toBe('说明.md');
  });
});
