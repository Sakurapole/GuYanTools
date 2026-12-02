import type { TransferTask } from '@/contracts/ftp';

export type TransferTaskStatusFilter = 'active' | 'paused' | 'completed' | 'failed' | null;

const activeStatuses = new Set(['pending', 'retrying', 'transferring']);

export function filterTransferTasks<T extends Pick<TransferTask, 'status'>>(
  tasks: T[],
  filter: TransferTaskStatusFilter
) {
  if (!filter) return tasks;
  if (filter === 'active') return tasks.filter((task) => activeStatuses.has(task.status));
  return tasks.filter((task) => task.status === filter);
}
