import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, PageLoader } from '@/components/feedback/states';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';

import { teamApi, useRoles } from '../api';
import { MemberActions } from '../components/MemberActions';

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });

export function MemberDetailPage() {
  const org = useScopedOrganization();
  const { membershipId = '' } = useParams();
  const member = useQuery({
    queryKey: ['organizations', org.id, 'members', membershipId],
    queryFn: ({ signal }) => teamApi.member(org.id, membershipId, signal),
  });
  const { data: roles } = useRoles(org.id);

  if (member.isPending) return <PageLoader label="Loading member" />;
  if (member.error) {
    return (
      <PageContainer>
        <ErrorState error={member.error} onRetry={() => void member.refetch()} />
      </PageContainer>
    );
  }
  const m = member.data;
  const role = roles?.find((r) => r.id === m.role.id);

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader
        eyebrow="Team member"
        title={
          <span className="flex items-center gap-4">
            <Avatar name={m.user.name} src={m.user.avatarUrl} size="lg" />
            {m.user.name}
          </span>
        }
        actions={<MemberActions organization={org} member={m} />}
      />
      <div className="grid gap-6">
        <Card>
          <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-muted">Email</p>
              <p>{m.user.email}</p>
            </div>
            <div>
              <p className="text-muted">Status</p>
              <Badge variant={m.status === 'active' ? 'success' : 'warning'}>{m.status}</Badge>
            </div>
            <div>
              <p className="text-muted">Role</p>
              <p>{m.isOwner ? 'Owner' : m.role.name}</p>
            </div>
            <div>
              <p className="text-muted">Joined</p>
              <p>{m.joinedAt ? date.format(new Date(m.joinedAt)) : '—'}</p>
            </div>
          </CardContent>
        </Card>
        {role && (
          <Card>
            <CardContent className="grid gap-3">
              <h2 className="eyebrow">What this role can do</h2>
              <ul className="flex flex-wrap gap-2">
                {role.permissions.map((permission) => (
                  <li key={permission}>
                    <Badge variant="outline">{permission}</Badge>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    </PageContainer>
  );
}
