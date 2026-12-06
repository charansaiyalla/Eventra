/**
 * Query-plan checks for the hot dashboard/reporting queries (Module 28): each
 * must be answered from an index (IXSCAN), not a collection scan.
 */
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { BookingModel } from '../../src/modules/bookings/booking.model.js';
import { PaymentModel } from '../../src/modules/payments/payment.model.js';

import { useTestDatabase } from './helpers/db.js';

useTestDatabase('query-plans');

type Stage = { stage?: string; indexName?: string; inputStage?: Stage; inputStages?: Stage[] };

function indexesUsed(plan: Stage | undefined, out: string[] = []): string[] {
  if (!plan) return out;
  if (plan.stage === 'IXSCAN' && plan.indexName) out.push(plan.indexName);
  indexesUsed(plan.inputStage, out);
  for (const s of plan.inputStages ?? []) indexesUsed(s, out);
  return out;
}

async function winning(model: typeof BookingModel | typeof PaymentModel, filter: object) {
  const explained = (await (model as typeof BookingModel)
    .find(filter)
    .explain('queryPlanner')) as unknown as { queryPlanner: { winningPlan: Stage } };
  const plan = explained.queryPlanner.winningPlan;
  return { indexes: indexesUsed(plan), json: JSON.stringify(plan) };
}

const since = new Date(Date.now() - 30 * 86_400_000);
const orgId = new Types.ObjectId();

describe('dashboard query plans', () => {
  it('organizer bookings in the last 30 days use org_confirmed', async () => {
    const p = await winning(BookingModel, { organizationId: orgId, confirmedAt: { $gte: since } });
    expect(p.indexes).toContain('org_confirmed');
    expect(p.json).not.toContain('COLLSCAN');
  });

  it('platform bookings in the last 30 days use confirmed_recent', async () => {
    const p = await winning(BookingModel, { confirmedAt: { $gte: since } });
    expect(p.indexes).toContain('confirmed_recent');
  });

  it('organizer captured revenue uses org_status_captured', async () => {
    const p = await winning(PaymentModel, {
      organizationId: orgId,
      status: 'captured',
      capturedAt: { $gte: since },
    });
    expect(p.indexes).toContain('org_status_captured');
  });

  it('the payment exception queue uses the partial needs_review index', async () => {
    const p = await winning(PaymentModel, { needsReview: true });
    expect(p.indexes).toContain('needs_review');
  });
});
