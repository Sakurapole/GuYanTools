import { describe, expect, it } from 'vitest';
import { shouldCloseSidebarOnDocumentMouseDown } from './sidebar_document_interaction';

describe('sidebar document interaction', () => {
  it('does not throw and closes when the legacy switch button is absent', () => {
    const target = {} as Node;
    const container = { contains: () => false };

    expect(() => shouldCloseSidebarOnDocumentMouseDown(target, container, null)).not.toThrow();
    expect(shouldCloseSidebarOnDocumentMouseDown(target, container, null)).toBe(true);
  });

  it('keeps the sidebar open for clicks inside the container or switch button', () => {
    const containerChild = {} as Node;
    const switchButtonChild = {} as Node;
    const container = { contains: (target: Node) => target === containerChild };
    const switchButton = { contains: (target: Node) => target === switchButtonChild };

    expect(shouldCloseSidebarOnDocumentMouseDown(containerChild, container, switchButton)).toBe(
      false
    );
    expect(
      shouldCloseSidebarOnDocumentMouseDown(switchButtonChild, container, switchButton)
    ).toBe(false);
  });
});
