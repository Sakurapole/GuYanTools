import { describe, expect, it } from 'vitest';
import { filterTransferTasks, type TransferTaskStatusFilter } from './ftpTransferFilters';

const tasks = [
  { id: 'pending', status: 'pending' },
  { id: 'retrying', status: 'retrying' },
  { id: 'transferring', status: 'transferring' },
  { id: 'paused', status: 'paused' },
  { id: 'completed', status: 'completed' },
  { id: 'failed', status: 'failed' },
].map((task) => task as { id: string; status: string });

describe('filterTransferTasks', () => {
  it('groups pending, retrying, and transferring tasks as active', () => {
    expect(idsFor('active')).toEqual(['pending', 'retrying', 'transferring']);
  });

  it('filters paused, completed, and failed tasks independently', () => {
    expect(idsFor('paused')).toEqual(['paused']);
    expect(idsFor('completed')).toEqual(['completed']);
    expect(idsFor('failed')).toEqual(['failed']);
  });

  it('returns every task when no status filter is selected', () => {
    expect(idsFor(null)).toEqual(tasks.map((task) => task.id));
  });
});

function idsFor(filter: TransferTaskStatusFilter) {
  return filterTransferTasks(tasks, filter).map((task) => task.id);
}
