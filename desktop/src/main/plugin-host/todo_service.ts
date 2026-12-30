import { randomUUID } from 'node:crypto';
import { dbManager, JsDatabase } from '@/core/database';
import type { CompleteTodoResult, CreateTodoPayload, Todo, TodoList, UpdateTodoPayload } from '@/contracts/todo';
import type { PluginRuntimeContext } from '@/contracts/plugin_host';
import type {
  PluginTodoCreateInput,
  PluginTodoItem,
  PluginTodoList,
  PluginTodoSearchInput,
  PluginTodoSearchResult,
  PluginTodoUpdateInput,
} from '@guyantools/plugin-sdk';
import { emitTodoEvent } from '../todo/events';
import { PluginContextGuard } from './context_guard';
import { PluginApiError } from './plugin_api_error';
import { ScopedHandleStore } from './scoped_handles';

type TodoDatabase = JsDatabase & {
  getAllTodoLists: () => Promise<TodoList[]>;
  searchTodos: (query: string) => Promise<Todo[]>;
  getAllTodos: () => Promise<Todo[]>;
  createTodo: (input: CreateTodoPayload) => Promise<Todo>;
  updateTodo: (todoId: string, input: UpdateTodoPayload) => Promise<Todo>;
  completeTodo: (todoId: string) => Promise<CompleteTodoResult>;
  deleteTodo: (todoId: string) => Promise<void>;
};

const db = () => dbManager.getDatabase() as TodoDatabase;

export class TodoHostService {
  private readonly handles = new ScopedHandleStore();

  constructor(private readonly guard = new PluginContextGuard()) {}

  private read(context: PluginRuntimeContext) {
    this.guard.requirePermission(context, 'todo.read');
  }

  private write(context: PluginRuntimeContext) {
    this.guard.requirePermission(context, 'todo.write');
  }

  private list(context: PluginRuntimeContext, handle: unknown) {
    return this.handles.resolve(context.pluginId, handle, 'todo.list');
  }

  private todo(context: PluginRuntimeContext, handle: unknown) {
    return this.handles.resolve(context.pluginId, handle, 'todo.item');
  }

  private mapList(pluginId: string, item: TodoList): PluginTodoList {
    return {
      handle: this.handles.issue(pluginId, 'todo.list', item.id),
      name: item.name,
      icon: item.icon,
      themeColor: item.themeColor,
      incompleteCount: item.incompleteCount,
    };
  }

  private mapTodo(pluginId: string, item: Todo): PluginTodoItem {
    return {
      handle: this.handles.issue(pluginId, 'todo.item', item.id),
      listHandle: this.handles.issue(pluginId, 'todo.list', item.listId),
      title: item.title,
      note: item.note,
      isCompleted: item.isCompleted,
      isImportant: item.isImportant,
      isMyDay: item.isMyDay,
      dueDate: item.dueDate,
      repeatRule: item.repeatRule,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }

  async listLists(context: PluginRuntimeContext) {
    this.read(context);
    return (await db().getAllTodoLists() as TodoList[])
      .filter((item) => item.id !== 'default-tasks')
      .map((item) => this.mapList(context.pluginId, item));
  }

  async search(context: PluginRuntimeContext, input: PluginTodoSearchInput) {
    this.read(context);
    const query = typeof input?.query === 'string' ? input.query.trim().slice(0, 500) : '';
    if (!query) return [] satisfies PluginTodoSearchResult[];
    const results = await db().searchTodos(query);
    return results.slice(0, 50).map((item) => ({
      handle: this.handles.issue(context.pluginId, 'todo.item', item.id),
      title: item.title,
      note: item.note,
      isCompleted: item.isCompleted,
      dueDate: item.dueDate,
      updatedAt: item.updatedAt,
    })) satisfies PluginTodoSearchResult[];
  }

  async readTodo(context: PluginRuntimeContext, handle: unknown) {
    this.read(context);
    const todoId = this.todo(context, handle);
    const item = (await db().getAllTodos()).find((candidate) => candidate.id === todoId);
    if (!item) throw new PluginApiError('INVALID_INPUT', 'PLUGIN_TODO_NOT_FOUND');
    return this.mapTodo(context.pluginId, item);
  }

  async create(context: PluginRuntimeContext, input: PluginTodoCreateInput) {
    this.write(context);
    const title = typeof input?.title === 'string' ? input.title.trim().slice(0, 500) : '';
    if (!title) throw new PluginApiError('INVALID_INPUT', 'PLUGIN_TODO_TITLE_INVALID');
    const item = await db().createTodo({
      id: randomUUID(),
      listId: this.list(context, input.listHandle),
      title,
      note: input.note?.slice(0, 20_000),
      isImportant: input.isImportant,
      isMyDay: input.isMyDay,
      dueDate: input.dueDate,
      repeatRule: input.repeatRule,
    });
    emitTodoEvent('todo.created', item);
    return this.mapTodo(context.pluginId, item);
  }

  async update(context: PluginRuntimeContext, handle: unknown, input: PluginTodoUpdateInput) {
    this.write(context);
    const todoId = this.todo(context, handle);
    const item = await db().updateTodo(todoId, {
      title: input.title?.slice(0, 500),
      note: input.note?.slice(0, 20_000),
      isImportant: input.isImportant,
      isMyDay: input.isMyDay,
      myDayDate: input.myDayDate,
      dueDate: input.dueDate,
      repeatRule: input.repeatRule,
    });
    return this.mapTodo(context.pluginId, item);
  }

  async complete(context: PluginRuntimeContext, handle: unknown) {
    this.write(context);
    const result = await db().completeTodo(this.todo(context, handle));
    emitTodoEvent('todo.completed', result.completedTodo);
    return this.mapTodo(context.pluginId, result.completedTodo);
  }

  async delete(context: PluginRuntimeContext, handle: unknown) {
    this.write(context);
    await db().deleteTodo(this.todo(context, handle));
  }

  clearPlugin(pluginId: string) {
    this.handles.clearPlugin(pluginId);
  }
}
