import { createHmac, timingSafeEqual } from 'node:crypto';

/*
 * Razorpay integration (REST API v1, Basic auth with key id / key secret).
 * The secret never leaves the server. All amounts are integer paise, which is
 * also Razorpay's unit for INR.
 */

export interface ProviderOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt: string | null;
}

/** The subset of Razorpay's payment entity we rely on. */
export interface ProviderPayment {
  id: string;
  order_id: string | null;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  amount: number;
  currency: string;
  method?: string | null;
  captured?: boolean;
  amount_refunded?: number;
  error_code?: string | null;
  error_description?: string | null;
  error_reason?: string | null;
  error_source?: string | null;
  created_at: number;
}

export interface ProviderRefund {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: 'pending' | 'processed' | 'failed';
  /** We send our refund id as the receipt, to find refunds after an uncertain call. */
  receipt?: string | null;
  created_at: number;
}

export interface PaymentGateway {
  readonly keyId: string;
  createOrder(input: {
    amount: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<ProviderOrder>;
  fetchPayment(paymentId: string): Promise<ProviderPayment>;
  fetchOrderPayments(orderId: string): Promise<ProviderPayment[]>;
  capturePayment(paymentId: string, amount: number, currency: string): Promise<ProviderPayment>;
  createRefund(
    paymentId: string,
    input: { amount: number; receipt: string; notes: Record<string, string> },
  ): Promise<ProviderRefund>;
  fetchRefund(paymentId: string, refundId: string): Promise<ProviderRefund>;
  fetchPaymentRefunds(paymentId: string): Promise<ProviderRefund[]>;
}

/**
 * Provider failure. `uncertain` means we can't know whether the operation
 * happened (timeout, network error, 5xx): callers must reconcile, never assume.
 */
export class PaymentProviderError extends Error {
  constructor(
    message: string,
    readonly uncertain: boolean,
    readonly status: number | null = null,
    readonly providerCode: string | null = null,
  ) {
    super(message);
    this.name = 'PaymentProviderError';
  }
}

function hmacHex(secret: string, payload: string | Buffer): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function safeEqualHex(expected: string, received: string): boolean {
  if (!/^[a-f0-9]+$/i.test(received)) return false;
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(received, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Checkout callback: HMAC-SHA256(order_id + "|" + payment_id, key_secret). */
export function verifyCheckoutSignature(
  keySecret: string,
  orderId: string,
  paymentId: string,
  signature: string,
): boolean {
  return safeEqualHex(hmacHex(keySecret, `${orderId}|${paymentId}`), signature);
}

/** Webhook: HMAC-SHA256(raw request body, webhook_secret) in `X-Razorpay-Signature`. */
export function verifyWebhookSignature(
  webhookSecret: string,
  rawBody: Buffer,
  signature: string,
): boolean {
  return safeEqualHex(hmacHex(webhookSecret, rawBody), signature);
}

export class HttpRazorpayGateway implements PaymentGateway {
  private readonly auth: string;

  constructor(
    readonly keyId: string,
    keySecret: string,
    private readonly baseUrl = 'https://api.razorpay.com/v1',
    private readonly timeoutMs = 15_000,
  ) {
    this.auth = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: this.auth, 'Content-Type': 'application/json' },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new PaymentProviderError(`Razorpay request failed: ${(err as Error).message}`, true);
    }
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // Non-JSON body (e.g. proxy error page).
    }
    if (!response.ok) {
      const error = (json as { error?: { code?: string; description?: string } } | null)?.error;
      throw new PaymentProviderError(
        error?.description ?? `Razorpay responded with HTTP ${response.status}`,
        response.status >= 500 || response.status === 429,
        response.status,
        error?.code ?? null,
      );
    }
    return json as T;
  }

  createOrder(input: {
    amount: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }) {
    return this.call<ProviderOrder>('POST', '/orders', input);
  }

  fetchPayment(paymentId: string) {
    return this.call<ProviderPayment>('GET', `/payments/${encodeURIComponent(paymentId)}`);
  }

  async fetchOrderPayments(orderId: string) {
    const body = await this.call<{ items: ProviderPayment[] }>(
      'GET',
      `/orders/${encodeURIComponent(orderId)}/payments`,
    );
    return body.items ?? [];
  }

  capturePayment(paymentId: string, amount: number, currency: string) {
    return this.call<ProviderPayment>(
      'POST',
      `/payments/${encodeURIComponent(paymentId)}/capture`,
      { amount, currency },
    );
  }

  createRefund(
    paymentId: string,
    input: { amount: number; receipt: string; notes: Record<string, string> },
  ) {
    return this.call<ProviderRefund>('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, {
      ...input,
      speed: 'normal',
    });
  }

  async fetchPaymentRefunds(paymentId: string) {
    const body = await this.call<{ items: ProviderRefund[] }>(
      'GET',
      `/payments/${encodeURIComponent(paymentId)}/refunds`,
    );
    return body.items ?? [];
  }

  fetchRefund(paymentId: string, refundId: string) {
    return this.call<ProviderRefund>(
      'GET',
      `/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`,
    );
  }
}
