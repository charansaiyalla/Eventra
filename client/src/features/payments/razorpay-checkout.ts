import type { CheckoutResponse, PaymentOrder } from './api';

/*
 * Razorpay Checkout (https://checkout.razorpay.com/v1/checkout.js), loaded on
 * demand. Only the public key id and the server-created order id reach the
 * browser; the result is handed back to our API for verification.
 */

const SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

interface RazorpayInstance {
  open(): void;
  on(
    event: 'payment.failed',
    handler: (response: { error: { description?: string } }) => void,
  ): void;
}
type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let loading: Promise<RazorpayConstructor> | null = null;

export function loadRazorpay(): Promise<RazorpayConstructor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  loading ??= new Promise<RazorpayConstructor>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () =>
      window.Razorpay ? resolve(window.Razorpay) : reject(new Error('Razorpay did not load'));
    script.onerror = () => {
      loading = null;
      reject(new Error('Could not load the payment window. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export interface CheckoutCallbacks {
  onSuccess: (response: CheckoutResponse) => void;
  onFailure: (message: string) => void;
  onDismiss: () => void;
}

export async function openRazorpayCheckout(
  order: PaymentOrder,
  callbacks: CheckoutCallbacks,
): Promise<void> {
  const Razorpay = await loadRazorpay();
  const checkout = new Razorpay({
    key: order.keyId,
    order_id: order.orderId,
    amount: order.amount,
    currency: order.currency,
    name: order.name,
    description: `${order.description} · ${order.reference}`,
    prefill: order.prefill,
    notes: { bookingId: order.bookingId },
    theme: { color: '#F05232' },
    handler: callbacks.onSuccess,
    modal: { ondismiss: callbacks.onDismiss, confirm_close: true },
  });
  checkout.on('payment.failed', (response) =>
    callbacks.onFailure(response.error.description ?? 'The payment was declined.'),
  );
  checkout.open();
}
