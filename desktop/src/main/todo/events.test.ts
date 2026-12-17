import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerTodoIpcHandlers } from './ipc';
import { startTodoScheduler, stopTodoScheduler } from './scheduler';
import { onPluginDomainEvent, type PluginDomainEvent } from '../plugin-host/domain_events';

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
const db = {
  createTodo: vi.fn(),
  completeTodo: vi.fn(),
  getPendingReminders: vi.fn().mockResolvedValue([]),
  getPlannedTodos: vi.fn(),
};
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, fn: () => Promise<unknown>) => handlers.set(name, fn) },
}));
vi.mock('../../core/database', () => ({ dbManager: { getDatabase: () => db } }));
vi.mock('../windows', () => ({ showNotification: vi.fn() }));
const events: PluginDomainEvent[] = [];
let off: () => void;
beforeEach(() => {
  off = onPluginDomainEvent((event) => events.push(event));
});
afterEach(() => {
  stopTodoScheduler();
  vi.useRealTimers();
  off();
  events.length = 0;
});

it('emits after committed tasks including the next repeating task', async () => {
  registerTodoIpcHandlers();
  const todo = { id: 'first', title: 'private', note: 'secret' };
  db.createTodo.mockResolvedValue(todo);
  db.completeTodo.mockResolvedValue({ completedTodo: todo, nextTodo: { id: 'second' } });
  await handlers.get('todo:create-todo')!(null, todo);
  await handlers.get('todo:complete-todo')!(null, todo.id);
  db.completeTodo.mockRejectedValueOnce(new Error('denied'));
  await expect(handlers.get('todo:complete-todo')!(null, todo.id)).rejects.toThrow('denied');
  expect(events).toEqual([
    { name: 'todo.created', data: { todoId: 'first' } },
    { name: 'todo.completed', data: { todoId: 'first' } },
    { name: 'todo.created', data: { todoId: 'second' } },
  ]);
});

it('uses local due dates once per day and releases the existing scheduler on stop', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 16, 23, 58));
  db.getPlannedTodos.mockResolvedValue([
    { id: 'today', dueDate: '2026-12-16', title: 'secret' },
    { id: 'tomorrow', dueDate: '2026-12-17' },
    { id: 'done', dueDate: '2026-12-16', isCompleted: true },
    { id: '/private', dueDate: '2026-12-16' },
  ]);
  startTodoScheduler();
  startTodoScheduler();
  await vi.advanceTimersByTimeAsync(120000);
  stopTodoScheduler();
  expect(vi.getTimerCount()).toBe(0);
  expect(events).toEqual([
    { name: 'todo.due', data: { todoId: 'today' } },
    { name: 'todo.due', data: { todoId: 'tomorrow' } },
  ]);
});

it('drops a due check still in flight at teardown', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 16));
  let resolve!: (rows: unknown[]) => void;
  db.getPlannedTodos.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  startTodoScheduler();
  await vi.advanceTimersByTimeAsync(5000);
  stopTodoScheduler();
  resolve([{ id: 'late', dueDate: '2026-12-16' }]);
  await Promise.resolve();
  expect(events).toEqual([]);
});
