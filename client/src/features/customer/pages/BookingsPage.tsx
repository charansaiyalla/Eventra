import { Ticket } from 'lucide-react';
import { Link } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';

/**
 * Booking history. Bookings don't exist until the checkout module (Module 17)
 * creates them; this page then lists the customer's real bookings. It never
 * shows sample data.
 */
export function BookingsPage() {
  return (
    <PageContainer>
      <PageHeader
        eyebrow="My account"
        title="Bookings"
        description="Your tickets and booking history."
      />
      <EmptyState
        icon={Ticket}
        title="No bookings yet"
        description="Book tickets for an event and they'll appear here with their status."
        action={
          <Button asChild variant="outline">
            <Link to="/events">Explore events</Link>
          </Button>
        }
      />
    </PageContainer>
  );
}
