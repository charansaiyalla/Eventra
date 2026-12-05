import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const add = vi.fn();
const close = vi.fn();
vi.mock('bullmq', () => ({
  Queue: class {
    add = add;
    close = close;
  },
  Worker: class {},
}));

const { BullMqExpiryScheduler, SweepOnlyScheduler } =
  await import('../../src/modules/reservations/expiry-scheduler.js');

const redis = { url: 'redis://localhost:6379', connectTimeoutMs: 1000 };

beforeEach(() => {
  add.mockReset();
  close.mockReset();
});

describe('reservation expiry scheduling', () => {
  it('schedules one delayed, deduplicated job per group, after the deadline', async () => {
    add.mockResolvedValue({});
    const scheduler = new BullMqExpiryScheduler(redis, pino({ level: 'silent' }));
    const expiresAt = new Date(Date.now() + 600_000);
    await scheduler.schedule('group-1', expiresAt);
    expect(add).toHaveBeenCalledWith(
      'expire',
      { groupId: 'group-1' },
      expect.objectContaining({ jobId: 'expire-group-1', attempts: 5 }),
    );
    const delay = (add.mock.calls[0]![2] as { delay: number }).delay;
    expect(delay).toBeGreaterThan(600_000);
    expect(delay).toBeLessThan(602_000);
  });

  it('never fails the reservation when Redis is unavailable (the sweep covers it)', async () => {
    add.mockRejectedValue(new Error('ECONNREFUSED'));
    const scheduler = new BullMqExpiryScheduler(redis, pino({ level: 'silent' }));
    await expect(scheduler.schedule('group-2', new Date())).resolves.toBeUndefined();
  });

  it('has a sweep-only fallback', async () => {
    await expect(new SweepOnlyScheduler().schedule()).resolves.toBeUndefined();
  });
});
