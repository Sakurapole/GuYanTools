export interface KnowledgeCanvasSnapEditor {
  user: {
    updateUserPreferences: (preferences: { isSnapMode: boolean }) => void;
  };
}

export function enableKnowledgeCanvasSnapping(editor: KnowledgeCanvasSnapEditor) {
  editor.user.updateUserPreferences({ isSnapMode: true });
}
