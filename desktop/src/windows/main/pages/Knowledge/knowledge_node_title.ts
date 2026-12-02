import type { KnowledgeNode } from '@/contracts/knowledge';

const PAGE_SUFFIX_BY_ICON: Record<string, string> = {
  'file-type': '.md',
  'layout-template': '.block',
  'layout-dashboard': '.canvas',
  'sticky-note': '.note',
};

export function getKnowledgeNodeDisplayTitle(
  node: Pick<KnowledgeNode, 'title' | 'nodeType' | 'icon'>
) {
  if (node.nodeType === 'folder' || node.nodeType === 'document') return node.title;
  if (/[.][^./\\]+$/u.test(node.title)) return node.title;
  const suffix = node.nodeType === 'quick_note' ? '.note' : PAGE_SUFFIX_BY_ICON[node.icon ?? ''];
  return suffix ? `${node.title}${suffix}` : node.title;
}
