export type KnowledgeFlowchartGeometryKind =
  | 'stadium'
  | 'rectangle'
  | 'diamond'
  | 'parallelogram'
  | 'document'
  | 'database'
  | 'subprocess'
  | 'ellipse'
  | 'hexagon'
  | 'cloud'
  | 'cylinder'
  | 'uml-actor'
  | 'uml-use-case'
  | 'uml-initial'
  | 'uml-final';

export function getKnowledgeFlowchartGeometryKind(kind: string): KnowledgeFlowchartGeometryKind {
  switch (kind) {
    case 'terminator':
      return 'stadium';
    case 'decision':
      return 'diamond';
    case 'input-output':
      return 'parallelogram';
    case 'ellipse':
      return 'ellipse';
    case 'hexagon':
      return 'hexagon';
    case 'document':
      return 'document';
    case 'database':
      return 'database';
    case 'subprocess':
      return 'subprocess';
    case 'uml-use-case':
      return 'uml-use-case';
    case 'uml-actor':
      return 'uml-actor';
    case 'uml-initial':
      return 'uml-initial';
    case 'uml-final':
      return 'uml-final';
    case 'network-cloud':
    case 'network-internet':
      return 'cloud';
    case 'network-router':
    case 'network-switch':
      return 'hexagon';
    case 'network-database':
      return 'database';
    case 'cylinder':
      return 'cylinder';
    case 'process':
    default:
      return 'rectangle';
  }
}
