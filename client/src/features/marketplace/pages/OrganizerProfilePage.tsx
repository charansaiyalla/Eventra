import { BadgeCheck, CalendarX2, ExternalLink, Globe, MapPin } from 'lucide-react';
import { useParams } from 'react-router';

import { PageContainer } from '@/components/common/page';
import { EmptyState, ErrorState, PageLoader } from '@/components/feedback/states';
import { Avatar } from '@/components/ui/avatar';
import { useSeo } from '@/lib/seo';

import { useOrganizerProfile } from '../api';
import { EventArtwork } from '../EventArtwork';
import { EventCard } from '../EventCard';

const SOCIAL_LABELS: Record<string, string> = {
  instagram: 'Instagram',
  x: 'X',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
};

export function OrganizerProfilePage() {
  const { slug = '' } = useParams();
  const { data, isPending, error, refetch } = useOrganizerProfile(slug);
  const profile = data?.organization;
  useSeo({
    title: profile ? `${profile.name} · Eventra` : 'Organizer · Eventra',
    description: profile?.description?.slice(0, 300),
    canonicalPath: `/organizers/${slug}`,
    image: profile?.coverImageUrl ?? profile?.logoUrl,
    // A missing or private profile is not a page worth indexing.
    noindex: Boolean(error),
    jsonLd: profile
      ? {
          '@context': 'https://schema.org',
          '@type': 'Organization',
          name: profile.name,
          url: profile.website ?? undefined,
          logo: profile.logoUrl ?? undefined,
        }
      : null,
  });

  if (isPending) return <PageLoader label="Loading organizer" />;
  if (error) {
    return (
      <PageContainer>
        <ErrorState error={error} title="Organizer not found" onRetry={() => void refetch()} />
      </PageContainer>
    );
  }
  const org = data.organization;
  const socials = Object.entries(org.socialLinks).filter((entry): entry is [string, string] =>
    Boolean(entry[1]),
  );

  return (
    <div>
      <div className="relative h-56 overflow-hidden md:h-72">
        <EventArtwork
          title={org.name}
          src={org.coverImageUrl}
          className="absolute inset-0 size-full"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background to-transparent" />
      </div>
      <PageContainer className="-mt-16 grid gap-10">
        <header className="relative grid gap-4 md:grid-cols-[auto_1fr] md:items-end">
          <Avatar
            name={org.name}
            src={org.logoUrl}
            size="xl"
            className="border-4 border-background"
          />
          <div className="grid gap-2">
            <h1 className="flex flex-wrap items-center gap-2 text-h1">
              {org.name}
              {org.verified && (
                <BadgeCheck className="size-7 text-accent" aria-label="Verified organizer" />
              )}
            </h1>
            <div className="flex flex-wrap gap-4 text-sm text-muted">
              {org.city && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-4" aria-hidden /> {org.city}
                </span>
              )}
              {org.website && (
                <a
                  href={org.website}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex items-center gap-1.5 hover:text-foreground"
                >
                  <Globe className="size-4" aria-hidden /> Website
                </a>
              )}
              {socials.map(([network, url]) => (
                <a
                  key={network}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  {SOCIAL_LABELS[network] ?? network}{' '}
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              ))}
            </div>
          </div>
        </header>
        {org.description && (
          <p className="max-w-3xl whitespace-pre-line text-lg text-foreground/85">
            {org.description}
          </p>
        )}

        <section aria-labelledby="upcoming-heading" className="grid gap-6">
          <h2 id="upcoming-heading" className="text-h2">
            Upcoming events <span className="text-muted">({data.upcomingCount})</span>
          </h2>
          {data.upcomingEvents.length === 0 ? (
            <EmptyState
              icon={CalendarX2}
              title="Nothing scheduled right now"
              description="Check back soon for new dates."
            />
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {data.upcomingEvents.map((event) => (
                <EventCard key={event.id} event={event} />
              ))}
            </div>
          )}
        </section>
      </PageContainer>
    </div>
  );
}
