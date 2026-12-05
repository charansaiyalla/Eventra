import { useEffect } from 'react';
import { Link, Outlet, useParams } from 'react-router';

import { PageContainer } from '@/components/common/page';
import { EmptyState, ErrorState, PageLoader } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { normalizeApiError } from '@/lib/api/api-error';
import { useOrganizationStore } from '@/stores/organization-store';

import { useOrganization } from '../api';
import type { OrganizationOutletContext } from '../use-scoped-organization';

/**
 * Loads `/organizer/:organizationId` (the API confirms membership) and
 * provides it to child pages. Remembers it as the active organization.
 */
export function OrganizationScope() {
  const { organizationId } = useParams();
  const query = useOrganization(organizationId);
  const setActive = useOrganizationStore((state) => state.setActiveOrganization);

  useEffect(() => {
    if (query.data) setActive(query.data.id);
  }, [query.data, setActive]);

  if (query.isPending) return <PageLoader label="Loading organization" />;

  if (query.error) {
    const error = normalizeApiError(query.error);
    return (
      <PageContainer>
        {error.status === 404 ? (
          <EmptyState
            title="Organization not found"
            description="It doesn't exist or you're not a member."
            action={
              <Button asChild variant="outline">
                <Link to="/organizer">Back to organizer</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        )}
      </PageContainer>
    );
  }

  const context: OrganizationOutletContext = { organization: query.data };
  return <Outlet context={context} />;
}
