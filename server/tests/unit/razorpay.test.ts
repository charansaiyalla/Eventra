import { createHmac } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  HttpRazorpayGateway,
  PaymentProviderError,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from '../../src/infrastructure/payments/razorpay.js';

const hmac = (secret: string, payload: string | Buffer) =>
  createHmac('sha256', secret).update(payload).digest('hex');

afterEach(() => vi.unstubAllGlobals());

describe('Razorpay signatures', () => {
  it('verifies checkout signatures over "order_id|payment_id"', () => {
    const signature = hmac('key-secret', 'order_ABC123|pay_XYZ789');
    expect(verifyCheckoutSignature('key-secret', 'order_ABC123', 'pay_XYZ789', signature)).toBe(
      true,
    );
    expect(verifyCheckoutSignature('key-secret', 'order_ABC123', 'pay_OTHER1', signature)).toBe(
      false,
    );
    expect(verifyCheckoutSignature('wrong-secret', 'order_ABC123', 'pay_XYZ789', signature)).toBe(
      false,
    );
    expect(verifyCheckoutSignature('key-secret', 'order_ABC123', 'pay_XYZ789', 'not-hex!')).toBe(
      false,
    );
    expect(
      verifyCheckoutSignature('key-secret', 'order_ABC123', 'pay_XYZ789', signature.slice(0, 10)),
    ).toBe(false);
  });

  it('verifies webhooks over the exact raw body', () => {
    const body = Buffer.from('{"event":"payment.captured","payload":{}}');
    const signature = hmac('hook-secret', body);
    expect(verifyWebhookSignature('hook-secret', body, signature)).toBe(true);
    // Re-serialized JSON (different whitespace) is NOT the same body.
    expect(
      verifyWebhookSignature(
        'hook-secret',
        Buffer.from('{"event": "payment.captured","payload":{}}'),
        signature,
      ),
    ).toBe(false);
    expect(verifyWebhookSignature('hook-secret', body, hmac('other', body))).toBe(false);
  });
});

describe('Razorpay HTTP client', () => {
  it('authenticates with Basic auth and never sends the secret in the body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'order_1',
          amount: 100,
          currency: 'INR',
          status: 'created',
          receipt: 'r',
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const gateway = new HttpRazorpayGateway('rzp_test_key', 'super-secret');
    await gateway.createOrder({ amount: 100, currency: 'INR', receipt: 'r', notes: {} });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.razorpay.com/v1/orders');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('rzp_test_key:super-secret').toString('base64')}`,
    );
    expect(init.body as string).not.toContain('super-secret');
  });

  it('classifies failures: timeouts and 5xx are uncertain, 4xx are definite', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('timeout')));
    const gateway = new HttpRazorpayGateway('k', 's');
    await expect(gateway.fetchPayment('pay_1')).rejects.toMatchObject({ uncertain: true });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })));
    await expect(gateway.fetchPayment('pay_1')).rejects.toMatchObject({
      uncertain: true,
      status: 503,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' },
          }),
          { status: 400 },
        ),
      ),
    );
    const err = await gateway.fetchPayment('pay_1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaymentProviderError);
    expect(err).toMatchObject({ uncertain: false, providerCode: 'BAD_REQUEST_ERROR' });
  });
});
