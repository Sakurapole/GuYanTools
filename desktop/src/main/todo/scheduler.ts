import { dbManager } from '../../core/database';
import { emitTodoEvent } from './events';
import type { Todo } from '@/contracts/todo';
import { showNotification } from '../windows';

let stopScheduler: (() => void) | undefined;
const CHECK_INTERVAL = 60_000; // 每 60 秒检查一次

async function checkReminders() {
  try {
    const db = dbManager.getDatabase();
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const pendingReminders = await db.getPendingReminders(now);

    for (const reminder of pendingReminders) {
      // 获取任务标题用于通知
      const todoTitle = '你有一个任务需要处理';

      try {
        await showNotification({
          type: 'richText',
          size: 'md',
          title: '⏰ 任务提醒',
          message: todoTitle,
          icon: 'clock',
          duration: 8000,
        });
      } catch (err) {
        console.error('[TodoScheduler] Failed to send notification:', err);
      }

      // 标记已发送
      try {
        await db.markReminderSent(reminder.id);
      } catch (err) {
        console.error('[TodoScheduler] Failed to mark reminder sent:', err);
      }
    }
  } catch (err) {
    // 数据库可能还没初始化，静默忽略
    if (String(err).includes('not initialized')) return;
    console.error('[TodoScheduler] Check error:', err);
  }
}

export function startTodoScheduler() {
  if (stopScheduler) return;
  let stopped = false;
  let checkingDue = false;
  let lastDate = '';
  const delivered = new Set<string>();

  // Deadlines are local calendar dates. Reminders can fire hours or days earlier.
  async function checkDue() {
    if (checkingDue || stopped) return;
    checkingDue = true;
    try {
      const planned: Todo[] = await dbManager.getDatabase().getPlannedTodos();
      if (stopped) return;
      const now = new Date();
      const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('-');
      if (today !== lastDate) {
        lastDate = today;
        delivered.clear();
      }
      for (const todo of planned) {
        if (todo.isCompleted || todo.dueDate !== today || delivered.has(todo.id)) continue;
        delivered.add(todo.id);
        emitTodoEvent('todo.due', todo);
      }
    } catch {
      if (!stopped) console.warn('[TodoScheduler] Due check failed');
    } finally {
      checkingDue = false;
    }
  }
  const tick = () => {
    void checkReminders();
    void checkDue();
  };
  const initial = setTimeout(tick, 5000);
  const interval = setInterval(tick, CHECK_INTERVAL);
  stopScheduler = () => {
    stopped = true;
    clearTimeout(initial);
    clearInterval(interval);
    delivered.clear();
  };
}

export function stopTodoScheduler() {
  stopScheduler?.();
  stopScheduler = undefined;
}
