import { emitPluginDomainEvent, isDomainIdentifier } from '../plugin-host/domain_events';

export function emitKnowledgeEvent(
  name: 'knowledge.created' | 'knowledge.updated' | 'knowledge.deleted',
  nodeId: string
) {
  if (isDomainIdentifier(nodeId)) emitPluginDomainEvent({ name, data: { nodeId } });
}
