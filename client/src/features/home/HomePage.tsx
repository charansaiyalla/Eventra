import type { PublicEventSummary } from '@eventra/shared';
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Flame,
  MapPin,
  Search,
  Sparkles,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { usePublicCategories } from '@/features/catalog/api';
import { CategoryIcon } from '@/features/catalog/CategoryIcon';
import { useMarketplaceHome } from '@/features/marketplace/api';
import { EventArtwork } from '@/features/marketplace/EventArtwork';
import { EventCard } from '@/features/marketplace/EventCard';
import { locationLabel } from '@/features/marketplace/labels';
import { RecommendedEvents } from '@/features/ai/RecommendedEvents';
import { cn } from '@/lib/utils';

const ease = [0.16, 1, 0.3, 1] as const;

function SearchEntry({ className }: { className?: string }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <form
      role="search"
      className={cn(
        'flex w-full max-w-xl gap-2 rounded-panel border border-border-strong bg-black/60 p-1.5 backdrop-blur-md',
        className,
      )}
      onSubmit={(e) => {
        e.preventDefault();
        void navigate(q.trim() ? `/events?q=${encodeURIComponent(q.trim())}` : '/events');
      }}
    >
      <label htmlFor="home-search" className="sr-only">
        Search events
      </label>
      <div className="relative flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <Input
          id="home-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Artists, comedians, workshops…"
          className="border-0 bg-transparent pl-9 focus-visible:ring-0"
        />
      </div>
      <Button type="submit" variant="primary">
        Search
      </Button>
    </form>
  );
}

/** Asymmetric collage of up to four real events (or brand tiles while the marketplace is empty). */
function HeroCollage({ events }: { events: PublicEventSummary[] }) {
  const tiles = events.slice(0, 4);
  const layout = [
    'col-span-7 row-span-4',
    'col-span-5 row-span-3 col-start-8 mt-10',
    'col-span-5 row-span-3 col-start-8 row-start-4',
    'col-span-6 row-span-2 col-start-2 row-start-5 -mt-6',
  ];
  return (
    <div className="relative grid h-[30rem] grid-cols-12 grid-rows-6 gap-3 lg:h-[36rem]">
      {layout.map((position, index) => {
        const event = tiles[index];
        const inner = (
          <>
            <EventArtwork
              title={event?.title ?? `Eventra ${index}`}
              src={event?.coverImageUrl ?? null}
              className="absolute inset-0 size-full transition-transform duration-700 group-hover:scale-105"
            />
            {event && (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-4 pt-12">
                <p className="line-clamp-2 font-heading text-base font-semibold leading-tight">
                  {event.title}
                </p>
                <p className="mt-1 truncate text-xs text-foreground/70">{locationLabel(event)}</p>
              </div>
            )}
          </>
        );
        return (
          <motion.div
            key={position}
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.7, delay: 0.08 * index, ease }}
            className={cn(
              'relative overflow-hidden rounded-panel border border-border shadow-overlay',
              position,
            )}
          >
            {event ? (
              <Link
                to={`/events/${event.slug}`}
                className="group absolute inset-0"
                aria-label={event.title}
              >
                {inner}
              </Link>
            ) : (
              <div className="group absolute inset-0">{inner}</div>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}

function Section({
  eyebrow,
  title,
  action,
  children,
}: {
  eyebrow: string;
  title: string;
  action?: { to: string; label: string };
  children: React.ReactNode;
}) {
  return (
    <section className="container-page py-14">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow mb-3">{eyebrow}</p>
          <h2 className="text-h2">{title}</h2>
        </div>
        {action && (
          <Button asChild variant="ghost">
            <Link to={action.to}>
              {action.label} <ArrowRight aria-hidden />
            </Link>
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

function CardGrid({ events }: { events: PublicEventSummary[] }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
      {events.map((event) => (
        <EventCard key={event.id} event={event} />
      ))}
    </div>
  );
}

export function HomePage() {
  const home = useMarketplaceHome();
  const categories = usePublicCategories();
  const data = home.data;
  const collage = data
    ? [...data.featured, ...data.trending, ...data.upcoming].filter(
        (event, index, all) => all.findIndex((e) => e.id === event.id) === index,
      )
    : [];
  const empty = data && data.upcoming.length === 0;

  return (
    <>
      <section className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-40 -top-40 size-[36rem] rounded-full bg-accent/20 blur-[120px]"
        />
        <div className="container-page grid gap-12 py-16 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:py-24">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease }}
            className="grid gap-8"
          >
            <p className="eyebrow">Concerts · Comedy · Conferences · Club nights</p>
            <h1 className="text-display">
              Find the night
              <br />
              you'll talk about <span className="text-accent">for years.</span>
            </h1>
            <p className="max-w-xl text-lg text-muted">
              Live experiences worth leaving the house for, from organizers who run them flawlessly.
            </p>
            <SearchEntry />
            <div className="flex flex-wrap gap-3">
              <Button size="lg" variant="primary" asChild>
                <Link to="/events">Explore events</Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link to="/organizer">
                  Host an event <ArrowUpRight aria-hidden />
                </Link>
              </Button>
            </div>
          </motion.div>
          {home.isPending ? (
            <Skeleton className="h-[30rem] rounded-panel lg:h-[36rem]" />
          ) : (
            <HeroCollage events={collage} />
          )}
        </div>
      </section>

      {home.error && (
        <div className="container-page py-10">
          <ErrorState error={home.error} onRetry={() => void home.refetch()} />
        </div>
      )}

      {empty && (
        <div className="container-page py-10">
          <EmptyState
            icon={Sparkles}
            title="The stage is being set"
            description="No events are on sale yet. Check back soon, or host the first one."
          />
        </div>
      )}

      {data && data.featured.length > 0 && (
        <Section
          eyebrow="Featured"
          title="Handpicked for this week"
          action={{ to: '/events', label: 'All events' }}
        >
          <div className="grid gap-5 md:grid-cols-3">
            {data.featured.slice(0, 3).map((event, index) => (
              <EventCard
                key={event.id}
                event={event}
                size="feature"
                className={index === 1 ? 'md:mt-12' : undefined}
              />
            ))}
          </div>
        </Section>
      )}

      {data && data.trending.length > 0 && (
        <Section eyebrow="Trending" title="What everyone's booking">
          <ol className="grid gap-3 md:grid-cols-2">
            {data.trending.slice(0, 6).map((event, index) => (
              <li key={event.id}>
                <Link
                  to={`/events/${event.slug}`}
                  className="flex items-center gap-4 rounded-card border border-border p-3 transition-colors hover:border-border-strong"
                >
                  <span className="w-8 font-heading text-3xl font-bold text-accent">
                    {index + 1}
                  </span>
                  <EventArtwork
                    title={event.title}
                    src={event.coverImageUrl}
                    className="h-16 w-24 shrink-0 rounded-md"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{event.title}</span>
                    <span className="block truncate text-sm text-muted">
                      {locationLabel(event)}
                    </span>
                  </span>
                  <Flame className="ml-auto size-4 shrink-0 text-accent" aria-hidden />
                </Link>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {data && data.upcoming.length > 0 && (
        <Section
          eyebrow="Upcoming"
          title="Coming up next"
          action={{ to: '/events', label: 'Explore' }}
        >
          <CardGrid events={data.upcoming.slice(0, 8)} />
        </Section>
      )}

      {categories.data && categories.data.length > 0 && (
        <Section
          eyebrow="Browse"
          title="Pick your scene"
          action={{ to: '/categories', label: 'All categories' }}
        >
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {categories.data.slice(0, 8).map((category) => (
              <li key={category.id}>
                <Link
                  to={`/events?category=${category.slug}`}
                  className="group flex items-center gap-3 rounded-card border border-border p-4 transition-colors hover:border-accent/60 hover:bg-accent-soft"
                >
                  <span className="grid size-10 place-items-center rounded-md bg-white/5 text-accent">
                    <CategoryIcon icon={category.icon} className="size-5" />
                  </span>
                  <span className="font-medium">{category.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {data && data.cities.length > 0 && (
        <Section
          eyebrow="Cities"
          title="Happening near you"
          action={{ to: '/cities', label: 'All cities' }}
        >
          <ul className="flex flex-wrap gap-3">
            {data.cities.map((city) => (
              <li key={city.cityKey}>
                <Link
                  to={`/events?city=${encodeURIComponent(city.city)}`}
                  className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm transition-colors hover:border-accent/60"
                >
                  <MapPin className="size-3.5 text-accent" aria-hidden /> {city.city}
                  <span className="text-muted">{city.eventCount}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {data && data.organizers.length > 0 && (
        <Section eyebrow="Organizers" title="The people behind the shows">
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.organizers.map((org) => (
              <li key={org.slug ?? org.name}>
                <Link
                  to={org.slug ? `/organizers/${org.slug}` : '/events'}
                  className="flex items-center gap-4 rounded-card border border-border p-4 transition-colors hover:border-border-strong"
                >
                  <Avatar name={org.name} src={org.logoUrl} size="lg" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 font-medium">
                      <span className="truncate">{org.name}</span>
                      {org.verified && (
                        <BadgeCheck
                          className="size-4 shrink-0 text-accent"
                          aria-label="Verified organizer"
                        />
                      )}
                    </span>
                    <span className="text-sm text-muted">
                      {org.upcomingEvents} upcoming event{org.upcomingEvents === 1 ? '' : 's'}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="container-page pt-6">
        <RecommendedEvents title="Picked for you" />
      </div>

      <section className="container-page pb-20 pt-6">
        <div className="relative overflow-hidden rounded-panel border border-border p-8 md:p-14">
          <div
            aria-hidden
            className="absolute inset-0 bg-[radial-gradient(80%_120%_at_100%_100%,rgb(240_82_50/0.35),transparent_60%)]"
          />
          <div className="relative grid gap-6 md:grid-cols-[1.5fr_1fr] md:items-end">
            <h2 className="text-h1">
              Run the event. <span className="text-accent">We'll run the tickets.</span>
            </h2>
            <div className="grid gap-4">
              <p className="text-muted">
                Publish in minutes, sell with atomic inventory, get paid securely.
              </p>
              <Button asChild size="lg" variant="primary" className="justify-self-start">
                <Link to="/organizer">Start organizing</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
