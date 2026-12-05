import type { Organization } from '@eventra/shared';
import { useOutletContext } from 'react-router';

export interface OrganizationOutletContext {
  organization: Organization;
}

/** The organization loaded by OrganizationScope for the current `/organizer/:organizationId` route. */
export function useScopedOrganization(): Organization {
  return useOutletContext<OrganizationOutletContext>().organization;
}
