export interface KnowledgeUmlCompartments {
  name: string;
  attributes: string;
  operations: string;
}

export const UML_COMPARTMENT_DELIMITER = '\n---\n';

const CLASS_LIKE_KINDS = new Set(['uml-class', 'uml-interface', 'uml-abstract-class', 'uml-enum']);

const DEFAULT_STATE_LABELS: Record<string, string> = {
  'uml-initial': '初始状态',
  'uml-final': '终止状态',
};

export function isKnowledgeClassLikeKind(kind: string): boolean {
  return CLASS_LIKE_KINDS.has(kind);
}

export function getKnowledgeUmlStereotype(kind: string): string | null {
  switch (kind) {
    case 'uml-interface':
      return '«interface»';
    case 'uml-abstract-class':
      return '«abstract»';
    case 'uml-enum':
      return '«enumeration»';
    default:
      return null;
  }
}

export function getDefaultUmlCompartments(
  kind: string,
  fallbackName = 'Class'
): KnowledgeUmlCompartments {
  if (kind === 'uml-interface') {
    return {
      name: fallbackName || '接口',
      attributes: '',
      operations: '+ operation(): void',
    };
  }
  return {
    name: fallbackName || '类',
    attributes: '+ property: Type',
    operations: '+ operation(): void',
  };
}

export function parseKnowledgeUmlCompartments(
  rawLabel: string,
  kind: string
): KnowledgeUmlCompartments {
  const normalized = String(rawLabel ?? '').replace(/\r\n/gu, '\n');
  if (!normalized.includes(UML_COMPARTMENT_DELIMITER)) {
    const defaults = getDefaultUmlCompartments(kind, normalized.trim() || '类');
    return {
      name: normalized,
      attributes: defaults.attributes,
      operations: defaults.operations,
    };
  }

  const parts = normalized.split(UML_COMPARTMENT_DELIMITER);
  return {
    name: parts[0] ?? '',
    attributes: parts[1] ?? '',
    operations: parts.slice(2).join(UML_COMPARTMENT_DELIMITER),
  };
}

export function serializeKnowledgeUmlCompartments(compartments: KnowledgeUmlCompartments): string {
  return [
    compartments.name.replace(/\r\n/gu, '\n'),
    compartments.attributes.replace(/\r\n/gu, '\n'),
    compartments.operations.replace(/\r\n/gu, '\n'),
  ].join(UML_COMPARTMENT_DELIMITER);
}

export function extractKnowledgeDiagramPlainText(rawLabel: string, kind: string): string {
  if (isKnowledgeClassLikeKind(kind)) {
    const normalized = String(rawLabel ?? '').replace(/\r\n/gu, '\n');
    if (!normalized.includes(UML_COMPARTMENT_DELIMITER)) {
      return normalized.trim();
    }
    return normalized
      .split(UML_COMPARTMENT_DELIMITER)
      .map((section) => section.trim())
      .filter(Boolean)
      .join('\n');
  }
  return String(rawLabel ?? '').trim();
}

export function isSpecialUmlStateKind(kind: string): boolean {
  return kind === 'uml-initial' || kind === 'uml-final';
}

export function hasVisibleSpecialStateLabel(rawLabel: string, kind: string): boolean {
  if (!isSpecialUmlStateKind(kind)) return true;
  const trimmed = String(rawLabel ?? '').trim();
  if (!trimmed) return false;
  return trimmed !== DEFAULT_STATE_LABELS[kind];
}
