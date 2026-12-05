import { createHmac } from 'node:crypto';

import {
  PaymentProviderError,
  type PaymentGateway,
  type ProviderOrder,
  type ProviderPayment,
  type ProviderRefund,
} from '../../../src/infrastructure/payments/razorpay.js';

export const TEST_RAZORPAY = {
  keyId: 'rzp_test_eventra',
  keySecret: 'test-key-secret-123',
  webhookSecret: 'test-webhook-secret',
};

export function checkoutSignature(orderId: string, paymentId: string): string {
  return createHmac('sha256', TEST_RAZORPAY.keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export function webhookSignature(body: string): string {
  return createHmac('sha256', TEST_RAZORPAY.webhookSecret).update(body).digest('hex');
}

let counter = 0;
const id = (prefix: string) =>
  `${prefix}_${(Date.now() + counter++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * In-memory Razorpay: orders, payment attempts and refunds, plus failure
 * injection to simulate timeouts / uncertain responses.
 */
export class FakeRazorpay implements PaymentGateway {
  readonly keyId = TEST_RAZORPAY.keyId;
  readonly orders = new Map<string, ProviderOrder>();
  readonly payments = new Map<string, ProviderPayment>();
  readonly refunds = new Map<string, ProviderRefund>();
  calls: string[] = [];
  private failures = new Map<string, { remaining: number; uncertain: boolean }>();
  /** If set, the next refund is created at the provider but the response "times out". */
  loseNextRefundResponse = false;

  failNext(method: keyof PaymentGateway, times = 1, uncertain = true): void {
    this.failures.set(method, { remaining: times, uncertain });
  }

  private maybeFail(method: string): void {
    this.calls.push(method);
    const failure = this.failures.get(method);
    if (failure && failure.remaining > 0) {
      failure.remaining -= 1;
      throw new PaymentProviderError(
        `simulated ${method} failure`,
        failure.uncertain,
        failure.uncertain ? 504 : 400,
      );
    }
  }

  createOrder(input: {
    amount: number;
    currency: string;
    receipt: string;
  }): Promise<ProviderOrder> {
    this.maybeFail('createOrder');
    const order: ProviderOrder = {
      id: id('order'),
      amount: input.amount,
      currency: input.currency,
      status: 'created',
      receipt: input.receipt,
    };
    this.orders.set(order.id, order);
    return Promise.resolve(order);
  }

  /** What a customer paying in the Razorpay popup produces. */
  pay(
    orderId: string,
    status: ProviderPayment['status'] = 'captured',
    overrides: Partial<ProviderPayment> = {},
  ): ProviderPayment {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`unknown order ${orderId}`);
    const payment: ProviderPayment = {
      id: id('pay'),
      order_id: orderId,
      status,
      amount: order.amount,
      currency: order.currency,
      method: 'upi',
      captured: status === 'captured',
      amount_refunded: 0,
      error_code: status === 'failed' ? 'BAD_REQUEST_ERROR' : null,
      error_description: status === 'failed' ? 'Payment declined by bank' : null,
      error_reason: status === 'failed' ? 'payment_failed' : null,
      error_source: status === 'failed' ? 'bank' : null,
      created_at: Math.floor(Date.now() / 1000) + counter++,
      ...overrides,
    };
    this.payments.set(payment.id, payment);
    return payment;
  }

  fetchPayment(paymentId: string): Promise<ProviderPayment> {
    this.maybeFail('fetchPayment');
    const payment = this.payments.get(paymentId);
    if (!payment)
      return Promise.reject(new PaymentProviderError('The id provided does not exist', false, 400));
    return Promise.resolve({ ...payment });
  }

  fetchOrderPayments(orderId: string): Promise<ProviderPayment[]> {
    this.maybeFail('fetchOrderPayments');
    return Promise.resolve(
      [...this.payments.values()].filter((p) => p.order_id === orderId).map((p) => ({ ...p })),
    );
  }

  capturePayment(paymentId: string, amount: number): Promise<ProviderPayment> {
    this.maybeFail('capturePayment');
    const payment = this.payments.get(paymentId);
    if (!payment || payment.status !== 'authorized' || payment.amount !== amount) {
      return Promise.reject(new PaymentProviderError('Capture not allowed', false, 400));
    }
    payment.status = 'captured';
    payment.captured = true;
    return Promise.resolve({ ...payment });
  }

  createRefund(
    paymentId: string,
    input: { amount: number; receipt: string },
  ): Promise<ProviderRefund> {
    this.maybeFail('createRefund');
    const payment = this.payments.get(paymentId);
    if (!payment || payment.status !== 'captured')
      return Promise.reject(new PaymentProviderError('Not refundable', false, 400));
    const refunded = payment.amount_refunded ?? 0;
    if (refunded + input.amount > payment.amount) {
      return Promise.reject(
        new PaymentProviderError('The refund amount exceeds the captured amount', false, 400),
      );
    }
    payment.amount_refunded = refunded + input.amount;
    const refund: ProviderRefund = {
      id: id('rfnd'),
      payment_id: paymentId,
      amount: input.amount,
      currency: payment.currency,
      status: 'pending',
      receipt: input.receipt,
      created_at: Math.floor(Date.now() / 1000),
    };
    this.refunds.set(refund.id, refund);
    if (this.loseNextRefundResponse) {
      this.loseNextRefundResponse = false;
      return Promise.reject(
        new PaymentProviderError('simulated timeout after refund was created', true, 504),
      );
    }
    return Promise.resolve({ ...refund });
  }

  fetchRefund(_paymentId: string, refundId: string): Promise<ProviderRefund> {
    this.maybeFail('fetchRefund');
    const refund = this.refunds.get(refundId);
    if (!refund) return Promise.reject(new PaymentProviderError('No such refund', false, 400));
    return Promise.resolve({ ...refund });
  }

  fetchPaymentRefunds(paymentId: string): Promise<ProviderRefund[]> {
    this.maybeFail('fetchPaymentRefunds');
    return Promise.resolve(this.refundsFor(paymentId).map((r) => ({ ...r })));
  }

  /** Refunds for a payment (reconciliation of uncertain refund calls). */
  refundsFor(paymentId: string): ProviderRefund[] {
    return [...this.refunds.values()].filter((r) => r.payment_id === paymentId);
  }

  settleRefund(refundId: string, status: 'processed' | 'failed'): ProviderRefund {
    const refund = this.refunds.get(refundId)!;
    refund.status = status;
    if (status === 'failed') {
      const payment = this.payments.get(refund.payment_id)!;
      payment.amount_refunded = (payment.amount_refunded ?? 0) - refund.amount;
    }
    return { ...refund };
  }
}
