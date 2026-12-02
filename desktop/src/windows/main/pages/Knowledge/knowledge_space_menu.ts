import type { ContextMenuItem } from '@/windows/main/composables/useContextMenu';

export interface KnowledgeSpaceMenuActions {
  createMarkdownPage: () => void;
  createCanvasPage: () => void;
  createBlockPage: () => void;
  createFolder: () => void;
}

export function createKnowledgeSpaceMenuItems(
  actions: KnowledgeSpaceMenuActions
): ContextMenuItem[] {
  return [
    {
      id: 'knowledge-space-create-markdown-page',
      label: '新建 Markdown 页面',
      action: actions.createMarkdownPage,
    },
    {
      id: 'knowledge-space-create-canvas-page',
      label: '新建画布页面',
      action: actions.createCanvasPage,
    },
    {
      id: 'knowledge-space-create-block-page',
      label: '新建块页面',
      action: actions.createBlockPage,
    },
    {
      id: 'knowledge-space-create-folder',
      label: '新建文件夹',
      divided: true,
      action: actions.createFolder,
    },
  ];
}
