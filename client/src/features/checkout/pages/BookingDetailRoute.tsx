import { PaymentPanel } from '@/features/payments/PaymentPanel';
import { RefundPanel } from '@/features/refunds/RefundPanel';

import { BookingDetailPage } from './BookingDetailPage';

/** Route entry for `/account/bookings/:bookingId`: payment and refund panels. */
export function BookingDetailRoute() {
  return (
    <BookingDetailPage
      paymentPanel={(booking) => (
        <>
          <PaymentPanel booking={booking} />
          <RefundPanel booking={booking} />
        </>
      )}
    />
  );
}
