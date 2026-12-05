import { Globe, Mail, MapPin, Pencil, Phone, Settings, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { InlineAlert } from '@/components/feedback/states';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

import { can } from '../api';
import { VerificationBadge } from '../components/VerificationBadge';
import { useScopedOrganization } from '../use-scoped-organization';

function Line({ icon: Icon, children }: { icon: typeof Mail; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 break-words">{children}</span>
    </li>
  );
}

/** Organization profile, as members see it. Actions follow the member's permissions. */
export function OrganizationOverviewPage() {
  const org = useScopedOrganization();
  const location = [org.address.city, org.address.countryCode].filter(Boolean).join(', ');

  return (
    <PageContainer>
      {org.coverImageUrl && (
        <img
          src={org.coverImageUrl}
          alt=""
          className="mb-8 aspect-[16/5] w-full rounded-panel border border-border object-cover"
        />
      )}
      <PageHeader
        eyebrow={`You are ${org.membership.isOwner ? 'the owner' : org.membership.role.name}`}
        title={
          <span className="flex flex-wrap items-center gap-4">
            <Avatar name={org.name} src={org.logoUrl} size="lg" />
            {org.name}
          </span>
        }
        actions={
          <>
            {can(org, 'organization.update') && (
              <Button asChild variant="outline">
                <Link to="edit">
                  <Pencil aria-hidden /> Edit
                </Link>
              </Button>
            )}
            {can(org, 'organization.settings.manage') && (
              <Button asChild variant="ghost">
                <Link to="settings">
                  <Settings aria-hidden /> Settings
                </Link>
              </Button>
            )}
          </>
        }
      />

      {org.status === 'suspended' && (
        <InlineAlert variant="danger" title="This organization is suspended" className="mb-6">
          Changes are disabled. Contact Eventra support for details.
        </InlineAlert>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Card>
          <CardContent className="grid gap-6">
            <p className="whitespace-pre-line text-muted">
              {org.description ?? 'No description yet.'}
            </p>
            <ul className="grid gap-3">
              <Line icon={Mail}>{org.contactEmail}</Line>
              {org.contactPhone && <Line icon={Phone}>{org.contactPhone}</Line>}
              {org.website && (
                <Line icon={Globe}>
                  <a
                    href={org.website}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="underline-offset-4 hover:underline"
                  >
                    {org.website}
                  </a>
                </Line>
              )}
              {location && <Line icon={MapPin}>{location}</Line>}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="grid gap-4 text-sm">
            <h2 className="eyebrow">Status</h2>
            <VerificationBadge status={org.verification.status} />
            <div className="flex items-center justify-between">
              <span className="text-muted">Profile</span>
              <Badge variant="outline">
                {org.settings.visibility === 'public' ? 'Public' : 'Private'}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted">URL</span>
              <code className="text-xs">/{org.slug}</code>
            </div>
            {can(org, 'organization.settings.manage') && org.verification.status !== 'verified' && (
              <Button asChild variant="outline" size="sm">
                <Link to="verification">
                  <ShieldCheck aria-hidden /> Verification
                </Link>
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
