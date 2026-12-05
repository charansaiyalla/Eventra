import { formatPaise, type EventImage, type PublicEventDetail } from '@eventra/shared';
import {
  AlertTriangle,
  BadgeCheck,
  CalendarDays,
  ExternalLink,
  MapPin,
  MonitorSmartphone,
  Share2,
  Ticket,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer } from '@/components/common/page';
import { ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { WishlistButton } from '@/features/customer/WishlistButton';
import { SALE_STATE } from '@/features/tickets/labels';
import { formatEventDateTime } from '@/lib/zoned-time';

import { usePublicEvent } from '../api';
import { EventArtwork } from '../EventArtwork';
import { mapUrl, priceLabel } from '../labels';

function Gallery({ images }: { images: EventImage[] }) {
  const [open, setOpen] = useState<EventImage | null>(null);
  if (images.length === 0) return null;
  return (
    <section aria-labelledby="gallery-heading" className="grid gap-4">
      <h2 id="gallery-heading" className="text-h3">
        Gallery
      </h2>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {images.map((image) => (
          <li key={image.id}>
            <button
              type="button"
              className="block aspect-video w-full overflow-hidden rounded-card border border-border"
              onClick={() => setOpen(image)}
              aria-label={image.alt ? `View ${image.alt}` : 'View image'}
            >
              {image.thumbnailUrl && (
                <img
                  src={image.thumbnailUrl}
                  alt={image.alt ?? ''}
                  loading="lazy"
                  className="size-full object-cover"
                />
              )}
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={open !== null} onOpenChange={(value) => !value && setOpen(null)}>
        <DialogContent className="max-w-5xl p-2">
          <DialogTitle className="sr-only">{open?.alt ?? 'Event image'}</DialogTitle>
          {open?.url && (
            <img
              src={open.url}
              alt={open.alt ?? ''}
              className="max-h-[80dvh] w-full rounded-md object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function TicketList({ event }: { event: PublicEventDetail }) {
  if (event.tickets.length === 0) {
    return <p className="text-sm text-muted">Tickets are not on sale yet.</p>;
  }
  return (
    <ul className="grid gap-3">
      {event.tickets.map((ticket) => {
        const state = SALE_STATE[ticket.saleState];
        const low = ticket.saleState === 'on_sale' && ticket.availableQuantity <= 10;
        return (
          <li key={ticket.id} className="grid gap-1 rounded-card border border-border p-4">
            <div className="flex items-start justify-between gap-3">
              <span className="font-medium">{ticket.name}</span>
              <span className="font-heading text-lg font-semibold">
                {ticket.price === 0 ? 'Free' : formatPaise(ticket.price, ticket.currency)}
              </span>
            </div>
            {ticket.description && <p className="text-sm text-muted">{ticket.description}</p>}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant={state.variant}>{state.label}</Badge>
              {low && <span className="text-warning">Only {ticket.availableQuantity} left</span>}
              {ticket.saleState === 'not_started' && ticket.salesStartAt && (
                <span className="text-muted">
                  Opens {formatEventDateTime(ticket.salesStartAt, event.timezone)}
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function PublicEventPage() {
  const { slug = '' } = useParams();
  const { data: event, isPending, error, refetch } = usePublicEvent(slug);

  if (isPending) return <PageLoader label="Loading event" />;
  if (error) {
    return (
      <PageContainer>
        <ErrorState
          error={error}
          title="We couldn't find this event"
          onRetry={() => void refetch()}
        />
      </PageContainer>
    );
  }

  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: event.title, url });
      else {
        await navigator.clipboard.writeText(url);
        toast.success('Link copied');
      }
    } catch {
      // Share sheet dismissed.
    }
  };
  const map = mapUrl(event.location);
  const location = event.location;

  return (
    <article>
      <div className="relative">
        <div className="relative h-[42vh] min-h-72 overflow-hidden md:h-[56vh]">
          <EventArtwork
            title={event.title}
            src={event.coverImage?.url ?? event.coverImageUrl}
            className="absolute inset-0 size-full"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
        </div>
        <div className="container-page relative -mt-40 grid gap-5 md:-mt-52">
          <div className="flex flex-wrap gap-2">
            {event.category && (
              <Link to={`/events?category=${event.category.slug}`}>
                <Badge variant="accent">{event.category.name}</Badge>
              </Link>
            )}
            {event.subcategory && (
              <Link to={`/events?category=${event.subcategory.slug}`}>
                <Badge variant="outline">{event.subcategory.name}</Badge>
              </Link>
            )}
          </div>
          <h1 className="text-display max-w-4xl">{event.title}</h1>
          {event.summary && <p className="max-w-2xl text-lg text-foreground/80">{event.summary}</p>}
        </div>
      </div>

      <div className="container-page grid gap-10 py-10 lg:grid-cols-[1fr_22rem]">
        <div className="grid min-w-0 content-start gap-10">
          {event.status === 'cancelled' && (
            <InlineAlert variant="danger" title="This event has been cancelled">
              {event.cancellationReason}
            </InlineAlert>
          )}
          {event.ended && event.status !== 'cancelled' && (
            <InlineAlert variant="info" title="This event has ended">
              Thanks to everyone who came.
            </InlineAlert>
          )}

          <dl className="grid gap-5 sm:grid-cols-2">
            <div className="flex gap-3">
              <CalendarDays className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
              <div>
                <dt className="eyebrow mb-1">When</dt>
                <dd>{formatEventDateTime(event.startsAt, event.timezone)}</dd>
                <dd className="text-sm text-muted">
                  until {formatEventDateTime(event.endsAt, event.timezone)}
                </dd>
                <dd className="text-xs text-muted">Times in {event.timezone}</dd>
              </div>
            </div>
            <div className="flex gap-3">
              {location.type === 'online' ? (
                <MonitorSmartphone className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
              ) : (
                <MapPin className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
              )}
              <div>
                <dt className="eyebrow mb-1">Where</dt>
                {location.type !== 'online' && (
                  <>
                    {location.venueName && <dd className="font-medium">{location.venueName}</dd>}
                    <dd className="text-sm text-muted">{location.formattedAddress}</dd>
                  </>
                )}
                {location.type !== 'offline' && (
                  <dd className="text-sm">
                    Online{location.onlinePlatform ? ` · ${location.onlinePlatform}` : ''}
                  </dd>
                )}
                {map && (
                  <dd>
                    <a
                      href={map}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sm text-accent hover:underline"
                    >
                      Open in Maps <ExternalLink className="size-3" aria-hidden />
                    </a>
                  </dd>
                )}
              </div>
            </div>
          </dl>

          {event.description && (
            <section aria-labelledby="about-heading" className="grid gap-4">
              <h2 id="about-heading" className="text-h3">
                About
              </h2>
              <p className="whitespace-pre-line leading-relaxed text-foreground/90">
                {event.description}
              </p>
              {event.tags.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {event.tags.map((tag) => (
                    <li key={tag}>
                      <Link to={`/events?q=${encodeURIComponent(tag)}`}>
                        <Badge variant="outline">#{tag}</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <Gallery images={event.gallery} />

          {(event.policies.ageLimit !== null ||
            event.policies.refundPolicyText ||
            event.policies.additionalInfo) && (
            <section aria-labelledby="policies-heading" className="grid gap-3">
              <h2 id="policies-heading" className="text-h3">
                Good to know
              </h2>
              {event.policies.ageLimit !== null && (
                <p className="flex items-center gap-2">
                  <AlertTriangle className="size-4 text-warning" aria-hidden /> Age{' '}
                  {event.policies.ageLimit}+
                </p>
              )}
              {event.policies.refundPolicyText && (
                <div>
                  <h3 className="font-medium">Refunds</h3>
                  <p className="whitespace-pre-line text-sm text-muted">
                    {event.policies.refundPolicyText}
                  </p>
                </div>
              )}
              {event.policies.additionalInfo && (
                <p className="whitespace-pre-line text-sm text-muted">
                  {event.policies.additionalInfo}
                </p>
              )}
            </section>
          )}

          <section aria-labelledby="organizer-heading" className="grid gap-3">
            <h2 id="organizer-heading" className="text-h3">
              Organizer
            </h2>
            <div className="flex items-center gap-4">
              <Avatar name={event.organizer.name} src={event.organizer.logoUrl} size="lg" />
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 font-medium">
                  {event.organizer.name}
                  {event.organizer.verified && (
                    <BadgeCheck className="size-4 text-accent" aria-label="Verified organizer" />
                  )}
                </p>
                {event.organizer.description && (
                  <p className="line-clamp-2 text-sm text-muted">{event.organizer.description}</p>
                )}
                {event.organizer.slug && (
                  <Link
                    to={`/organizers/${event.organizer.slug}`}
                    className="text-sm text-accent hover:underline"
                  >
                    More from this organizer
                  </Link>
                )}
              </div>
            </div>
          </section>
        </div>

        <aside
          id="tickets"
          aria-labelledby="tickets-heading"
          className="lg:sticky lg:top-24 lg:self-start"
        >
          <Card>
            <CardContent className="grid gap-5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="tickets-heading" className="font-heading text-xl font-semibold">
                  Tickets
                </h2>
                <span className="text-sm text-muted">{priceLabel(event)}</span>
              </div>
              <TicketList event={event} />
              <div className="grid gap-2">
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!event.available}
                  onClick={() =>
                    document.getElementById('tickets')?.scrollIntoView({ behavior: 'smooth' })
                  }
                >
                  <Ticket aria-hidden /> {event.available ? 'Get tickets' : 'Not on sale'}
                </Button>
                {event.status === 'published' && (
                  <WishlistButton eventId={event.id} eventTitle={event.title} />
                )}
                <Button variant="ghost" onClick={() => void share()}>
                  <Share2 aria-hidden /> Share
                </Button>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>
    </article>
  );
}
