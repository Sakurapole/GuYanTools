type ContainsTarget = {
  contains: (target: Node) => boolean;
};

export function shouldCloseSidebarOnDocumentMouseDown(
  target: Node | null,
  container: ContainsTarget | null,
  switchButton: ContainsTarget | null
): boolean {
  if (!target) return true;
  return !(container?.contains(target) || switchButton?.contains(target));
}
