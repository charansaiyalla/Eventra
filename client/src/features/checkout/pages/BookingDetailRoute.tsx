import { BookingTicketsPanel } from '@/features/my-tickets/BookingTicketsPanel';
import { PaymentPanel } from '@/features/payments/PaymentPanel';
import { RefundPanel } from '@/features/refunds/RefundPanel';

import { BookingDetailPage } from './BookingDetailPage';

/** Route entry for `/account/bookings/:bookingId`: tickets, payment and refund panels. */
export function BookingDetailRoute() {
  return (
    <BookingDetailPage
      paymentPanel={(booking) => (
        <>
          <BookingTicketsPanel booking={booking} />
          <PaymentPanel booking={booking} />
          <RefundPanel booking={booking} />
        </>
      )}
    />
  );
}
