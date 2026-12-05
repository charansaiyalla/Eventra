import type { RefundRules } from '@eventra/shared';

/** Stored rules -> API shape (defaults: no customer cancellations, approval required). */
export function refundRulesOf(stored: Partial<RefundRules> | null | undefined): RefundRules {
  return {
    allowCancellation: stored?.allowCancellation ?? false,
    requiresApproval: stored?.requiresApproval ?? true,
    tiers: (stored?.tiers ?? [])
      .map((t) => ({ hoursBeforeStart: t.hoursBeforeStart, refundBps: t.refundBps }))
      .sort((a, b) => b.hoursBeforeStart - a.hoursBeforeStart),
  };
}

/**
 * Refund share for a cancellation `hoursBeforeStart` hours before the event:
 * the first (largest-hours) tier the request still meets. 0 = not refundable.
 */
export function applicableRefundBps(rules: RefundRules, hoursBeforeStart: number): number {
  if (!rules.allowCancellation || hoursBeforeStart <= 0) return 0;
  const tier = rules.tiers.find((t) => hoursBeforeStart >= t.hoursBeforeStart);
  return tier?.refundBps ?? 0;
}
