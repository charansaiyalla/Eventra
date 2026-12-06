import { formatPaise } from '@eventra/shared';
import { CalendarHeart, Heart, Settings, Ticket, User } from 'lucide-react';
import { Link } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EventCard } from '@/features/marketplace/EventCard';
import { formatEventDateTime } from '@/lib/zoned-time';
import { RecommendedEvents } from '@/features/ai/RecommendedEvents';
import { useAuthStore } from '@/stores/auth-store';

import { useCustomerDashboard } from '../api';

function Stat({
  icon: Icon,
  label,
  value,
  to,
}: {
  icon: typeof Heart;
  label: string;
  value: number;
  to: string;
}) {
  return (
    <Link
      to={to}
      className="rounded-card border border-border p-5 transition-colors hover:border-border-strong"
    >
      <Icon className="mb-3 size-5 text-accent" aria-hidden />
      <p className="font-heading text-3xl font-semibold">{value}</p>
      <p className="text-sm text-muted">{label}</p>
    </Link>
  );
}

export function CustomerDashboardPage() {
  const user = useAuthStore((state) => state.user);
  const { data, isPending, error, refetch } = useCustomerDashboard();
  const firstName = user?.name.split(' ')[0] ?? 'there';

  return (
    <PageContainer>
      <PageHeader
        eyebrow="My account"
        title={`Hi, ${firstName}`}
        description="Your tickets, saved events and account in one place."
      />
      {isPending ? (
        <div className="grid gap-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-64" />
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="grid gap-10">
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat
              icon={Ticket}
              label="Upcoming bookings"
              value={data.upcomingBookings.length}
              to="/account/bookings"
            />
            <Stat
              icon={Heart}
              label="Saved events"
              value={data.wishlist.count}
              to="/account/wishlist"
            />
            <Stat icon={User} label="Profile" value={1} to="/account/profile" />
          </div>

          <RecommendedEvents />

          <section aria-labelledby="bookings-heading" className="grid gap-4">
            <div className="flex items-end justify-between gap-3">
              <h2 id="bookings-heading" className="text-h3">
                Upcoming bookings
              </h2>
              <span className="flex gap-4">
                <Link to="/account/tickets" className="text-sm text-accent hover:underline">
                  My tickets
                </Link>
                <Link to="/account/bookings" className="text-sm text-accent hover:underline">
                  All bookings
                </Link>
              </span>
            </div>
            {data.upcomingBookings.length === 0 ? (
              <EmptyState
                icon={Ticket}
                title="No upcoming bookings"
                description="When you book tickets, they'll show up here."
                action={
                  <Button asChild variant="outline">
                    <Link to="/events">Explore events</Link>
                  </Button>
                }
              />
            ) : (
              <ul className="grid gap-3">
                {data.upcomingBookings.map((booking) => (
                  <li key={booking.id}>
                    <Link
                      to={`/account/bookings/${booking.id}`}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4 hover:border-border-strong"
                    >
                      <span>
                        <span className="block font-medium">{booking.eventTitle}</span>
                        <span className="text-sm text-muted">
                          {formatEventDateTime(booking.startsAt, booking.timezone)}
                        </span>
                      </span>
                      <span className="text-sm text-muted">
                        {booking.quantity} × · {formatPaise(booking.totalAmount, booking.currency)}{' '}
                        · {booking.reference}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="saved-heading" className="grid gap-4">
            <div className="flex items-end justify-between gap-3">
              <h2 id="saved-heading" className="text-h3">
                Saved for later
              </h2>
              <Link to="/account/wishlist" className="text-sm text-accent hover:underline">
                Wishlist
              </Link>
            </div>
            {data.wishlist.upcoming.length === 0 ? (
              <EmptyState
                icon={CalendarHeart}
                title="Nothing saved yet"
                description="Tap the heart on any event to save it here."
              />
            ) : (
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                {data.wishlist.upcoming.map(
                  (item) => item.event && <EventCard key={item.eventId} event={item.event} />,
                )}
              </div>
            )}
          </section>

          {data.recentActivity.length > 0 && (
            <section aria-labelledby="activity-heading" className="grid gap-4">
              <h2 id="activity-heading" className="text-h3">
                Recent activity
              </h2>
              <Card>
                <CardContent className="grid gap-2">
                  {data.recentActivity.map((activity) => (
                    <p
                      key={activity.at + activity.label}
                      className="flex justify-between gap-3 text-sm"
                    >
                      {activity.href ? (
                        <Link to={activity.href} className="hover:underline">
                          {activity.label}
                        </Link>
                      ) : (
                        activity.label
                      )}
                      <span className="text-muted">
                        {new Date(activity.at).toLocaleDateString()}
                      </span>
                    </p>
                  ))}
                </CardContent>
              </Card>
            </section>
          )}

          <section aria-label="Account shortcuts" className="flex flex-wrap gap-3">
            <Button asChild variant="outline">
              <Link to="/account/profile">
                <User aria-hidden /> Profile
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/account/settings">
                <Settings aria-hidden /> Settings
              </Link>
            </Button>
          </section>
        </div>
      )}
    </PageContainer>
  );
}
