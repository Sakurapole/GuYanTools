import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';

export type KnowledgeRichTextController = {
  shapeId: string;
  editor: Editor;
  beginEditing: () => void;
};

type RegisteredEditor = Pick<KnowledgeRichTextController, 'editor' | 'beginEditing'>;

type KnowledgeRichTextContextValue = {
  selectedShapeId: string | null;
  setSelectedShapeId: (shapeId: string | null) => void;
  register: (shapeId: string, entry: RegisteredEditor) => () => void;
  controller: KnowledgeRichTextController | null;
};

const KnowledgeRichTextContext = createContext<KnowledgeRichTextContextValue | null>(null);

export function KnowledgeRichTextProvider({ children }: { children: ReactNode }) {
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [controllers, setControllers] = useState<Record<string, RegisteredEditor>>({});
  const register = useCallback((shapeId: string, entry: RegisteredEditor) => {
    setControllers((current) => ({ ...current, [shapeId]: entry }));
    return () =>
      setControllers((current) => {
        if (current[shapeId] !== entry) return current;
        const next = { ...current };
        delete next[shapeId];
        return next;
      });
  }, []);

  const value = useMemo<KnowledgeRichTextContextValue>(() => {
    return {
      selectedShapeId,
      setSelectedShapeId,
      register,
      controller:
        selectedShapeId && controllers[selectedShapeId]
          ? { shapeId: selectedShapeId, ...controllers[selectedShapeId] }
          : null,
    };
  }, [controllers, register, selectedShapeId]);

  return (
    <KnowledgeRichTextContext.Provider value={value}>{children}</KnowledgeRichTextContext.Provider>
  );
}

export function useKnowledgeRichTextContext() {
  const context = useContext(KnowledgeRichTextContext);
  if (!context) throw new Error('useKnowledgeRichTextContext must be used inside its provider');
  return context;
}
