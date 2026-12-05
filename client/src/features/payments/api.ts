import { useQuery } from '@tanstack/react-query';

import { api } from '@/lib/api/api-client';

export interface PaymentOrder {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  bookingId: string;
  reference: string;
  name: string;
  description: string;
  prefill: { name: string; email: string };
}

export interface PaymentResult {
  bookingId: string;
  bookingStatus: string;
  paymentStatus: string;
  outcome: 'confirmed' | 'failed' | 'pending_verification' | 'needs_review' | 'unchanged';
}

export interface CheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export const paymentsApi = {
  config: (signal?: AbortSignal) => api.get<{ enabled: boolean }>('/payments/config', { signal }),
  createOrder: (bookingId: string) =>
    api.post<PaymentOrder>(`/bookings/${bookingId}/payment-order`),
  /** The callback is only a signal: the server re-checks the signature and asks Razorpay. */
  verify: (response: CheckoutResponse) => api.post<PaymentResult>('/payments/verify', response),
};

export function usePaymentsConfig() {
  return useQuery({
    queryKey: ['payments', 'config'],
    queryFn: ({ signal }) => paymentsApi.config(signal),
    staleTime: 5 * 60_000,
  });
}
