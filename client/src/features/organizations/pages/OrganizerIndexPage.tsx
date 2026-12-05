import { Building2, Plus } from 'lucide-react';
import { Link, Navigate } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState, PageLoader } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { useOrganizationStore } from '@/stores/organization-store';

import { useMyOrganizations } from '../api';

/** `/organizer`: onboarding when the user has no organization, otherwise the last one used. */
export function OrganizerIndexPage() {
  const { data, isPending, error, refetch } = useMyOrganizations();
  const activeId = useOrganizationStore((state) => state.activeOrganizationId);

  if (isPending) return <PageLoader label="Loading your organizations" />;
  if (error) {
    return (
      <PageContainer>
        <ErrorState error={error} onRetry={() => void refetch()} />
      </PageContainer>
    );
  }

  if (data.length > 0) {
    // The remembered ID is only a hint: it must be one of the user's organizations.
    const target = data.find((o) => o.id === activeId) ?? data[0]!;
    return <Navigate to={`/organizer/${target.id}`} replace />;
  }

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader
        eyebrow="Organizer"
        title="Host events on Eventra"
        description="Create an organization to publish events, sell tickets and work with your team."
      />
      <EmptyState
        icon={Building2}
        title="You don't have an organization yet"
        description="It takes a minute. You can invite teammates and get verified afterwards."
        action={
          <Button asChild variant="primary">
            <Link to="/organizer/new">
              <Plus aria-hidden /> Create organization
            </Link>
          </Button>
        }
      />
    </PageContainer>
  );
}
