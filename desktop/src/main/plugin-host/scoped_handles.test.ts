import { describe, expect, it } from 'vitest';
import { ScopedHandleStore } from './scoped_handles';

describe('ScopedHandleStore', () => {
  it('keeps handles opaque and scoped to the owning plugin and kind', () => {
    const store = new ScopedHandleStore();
    const handle = store.issue('plugin.a', 'todo.item', 'raw-todo-id');
    expect(handle).not.toContain('raw-todo-id');
    expect(store.resolve('plugin.a', handle, 'todo.item')).toBe('raw-todo-id');
    expect(() => store.resolve('plugin.b', handle, 'todo.item')).toThrow('PLUGIN_HANDLE_EXPIRED');
    expect(() => store.resolve('plugin.a', handle, 'knowledge.page')).toThrow('PLUGIN_HANDLE_EXPIRED');
  });

  it('expires handles', () => {
    const store = new ScopedHandleStore();
    const handle = store.issue('plugin.a', 'knowledge.page', 'page-1', -1);
    expect(() => store.resolve('plugin.a', handle, 'knowledge.page')).toThrow('PLUGIN_HANDLE_EXPIRED');
  });
});
