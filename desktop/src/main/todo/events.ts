import type { Todo } from '@/contracts/todo';
import { emitPluginDomainEvent, isDomainIdentifier } from '../plugin-host/domain_events';

export function emitTodoEvent(name: 'todo.created' | 'todo.completed' | 'todo.due', todo: Todo) {
  if (isDomainIdentifier(todo.id)) emitPluginDomainEvent({ name, data: { todoId: todo.id } });
}
