import { describe, expect, it, vi } from 'vitest';
import { BrowserHandoffStore } from './handoff';
describe('BrowserHandoffStore', () => {
  it('keeps transitions idempotency-safe and recoverable', () => {
    const store = new BrowserHandoffStore();
    const record = store.prepare('p', 'b');
    expect(store.transition(record.id, 'confirmed', { taskId: 't' }).status).toBe('confirmed');
    expect(() => store.transition(record.id, 'rejected')).toThrow('BROWSER_HANDOFF_FINAL');
  });
  it('marks prepared records for recovery after disconnect', () => {
    const store = new BrowserHandoffStore();
    const record = store.prepare('p', 'b');
    expect(store.recover(record.id).status).toBe('recovery-required');
  });
  it('rejects expired records', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(100).mockReturnValue(1000);
    const store = new BrowserHandoffStore();
    const record = store.prepare('p', 'b', 10);
    expect(() => store.transition(record.id, 'confirmed')).toThrow('BROWSER_HANDOFF_EXPIRED');
    vi.restoreAllMocks();
  });
});
