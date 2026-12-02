import { describe, expect, it } from 'vitest';
import { getKnowledgeMenuPosition } from './knowledge_menu_position';

describe('getKnowledgeMenuPosition', () => {
  it('right-aligns the menu to its trigger without crossing the viewport edge', () => {
    expect(
      getKnowledgeMenuPosition(
        { top: 72, right: 1688, bottom: 112, left: 1590 },
        { width: 1708, height: 960 },
        { width: 220, height: 250 }
      )
    ).toEqual({ x: 1468, y: 118 });
  });

  it('opens above the trigger when there is not enough room below', () => {
    expect(
      getKnowledgeMenuPosition(
        { top: 760, right: 500, bottom: 800, left: 400 },
        { width: 1200, height: 900 },
        { width: 220, height: 250 }
      )
    ).toEqual({ x: 280, y: 504 });
  });
});
