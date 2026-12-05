import { PaymentPanel } from '@/features/payments/PaymentPanel';

import { BookingDetailPage } from './BookingDetailPage';

/** Route entry for `/account/bookings/:bookingId`, with the Razorpay payment panel. */
export function BookingDetailRoute() {
  return <BookingDetailPage paymentPanel={(booking) => <PaymentPanel booking={booking} />} />;
}
