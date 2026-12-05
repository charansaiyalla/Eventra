import { useMutation } from '@tanstack/react-query';
import { Crown, KeyRound, Mail, RotateCw, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { can, orgKeys } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { getErrorMessage } from '@/lib/api/api-error';
import { queryClient } from '@/app/query-client';

import { teamApi, useInvitations, useMembers, useRefreshTeam } from '../api';
import { InviteMemberDialog } from '../components/InviteMemberDialog';
import { MemberActions } from '../components/MemberActions';

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function MembersTable() {
  const org = useScopedOrganization();
  const { data, isPending, error, refetch } = useMembers(org.id);

  if (isPending) return <Skeleton className="h-40" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Member</TableHead>
          <TableHead>Role</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="hidden md:table-cell">Joined</TableHead>
          <TableHead className="w-12">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.map((member) => (
          <TableRow key={member.membershipId}>
            <TableCell>
              <Link
                to={`members/${member.membershipId}`}
                className="flex items-center gap-3 hover:underline"
              >
                <Avatar name={member.user.name} src={member.user.avatarUrl} size="sm" />
                <span className="grid">
                  <span className="font-medium">
                    {member.user.name}
                    {member.isSelf && <span className="text-muted"> (you)</span>}
                  </span>
                  <span className="text-xs text-muted">{member.user.email}</span>
                </span>
              </Link>
            </TableCell>
            <TableCell>
              <span className="inline-flex items-center gap-1.5">
                {member.isOwner && <Crown className="size-3.5 text-accent" aria-label="Owner" />}
                {member.role.name}
              </span>
            </TableCell>
            <TableCell>
              <Badge variant={member.status === 'active' ? 'success' : 'warning'}>
                {member.status}
              </Badge>
            </TableCell>
            <TableCell className="hidden text-muted md:table-cell">
              {member.joinedAt ? date.format(new Date(member.joinedAt)) : '—'}
            </TableCell>
            <TableCell>
              <MemberActions organization={org} member={member} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function InvitationsTable() {
  const org = useScopedOrganization();
  const canInvite = can(org, 'team.invite');
  const { data, isPending, error, refetch } = useInvitations(org.id);
  const refresh = useRefreshTeam(org.id);

  const resend = useMutation({
    mutationFn: (id: string) => teamApi.resend(org.id, id),
    onSuccess: (inv) => {
      toast.success(`Invitation resent to ${inv.email}`);
      void refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => teamApi.revoke(org.id, id),
    onSuccess: () => {
      toast.success('Invitation revoked');
      void refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (isPending) return <Skeleton className="h-24" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (data.length === 0) {
    return (
      <EmptyState
        icon={Mail}
        title="No pending invitations"
        description="Invite people to work on your events with you."
      />
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Email</TableHead>
          <TableHead>Role</TableHead>
          <TableHead className="hidden md:table-cell">Expires</TableHead>
          {canInvite && (
            <TableHead className="w-28">
              <span className="sr-only">Actions</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.map((inv) => (
          <TableRow key={inv.id}>
            <TableCell>{inv.email}</TableCell>
            <TableCell>{inv.role.name}</TableCell>
            <TableCell className="hidden text-muted md:table-cell">
              {date.format(new Date(inv.expiresAt))}
            </TableCell>
            {canInvite && (
              <TableCell className="flex justify-end gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Resend invitation to ${inv.email}`}
                  loading={resend.isPending && resend.variables === inv.id}
                  onClick={() => resend.mutate(inv.id)}
                >
                  <RotateCw aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Revoke invitation to ${inv.email}`}
                  onClick={() => revoke.mutate(inv.id)}
                >
                  <X aria-hidden />
                </Button>
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function LeaveOrganization() {
  const org = useScopedOrganization();
  const navigate = useNavigate();
  const leave = useMutation({
    mutationFn: () => teamApi.leave(org.id),
    onSuccess: () => {
      toast.success(`You left ${org.name}`);
      void queryClient.invalidateQueries({ queryKey: orgKeys.all });
      void navigate('/organizer', { replace: true });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  if (org.membership.isOwner) return null;

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost">Leave organization</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>Leave {org.name}?</AlertDialogTitle>
        <AlertDialogDescription>
          You'll lose access right away. Someone will need to invite you again.
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="ghost">Stay</Button>
          </AlertDialogCancel>
          <Button variant="destructive" loading={leave.isPending} onClick={() => leave.mutate()}>
            Leave
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function TeamPage() {
  const org = useScopedOrganization();

  if (!can(org, 'team.read')) {
    return (
      <PageContainer>
        <PageHeader eyebrow={org.name} title="Team" />
        <EmptyState title="You can't view the team" description="Ask an admin for access." />
        <div className="mt-6">
          <LeaveOrganization />
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        eyebrow={org.name}
        title="Team"
        description="Who can manage this organization, and what they can do."
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="roles">
                <KeyRound aria-hidden /> Roles
              </Link>
            </Button>
            {can(org, 'team.invite') && <InviteMemberDialog organizationId={org.id} />}
          </>
        }
      />
      <Tabs defaultValue="members">
        <TabsList>
          <TabsTrigger value="members">Members</TabsTrigger>
          <TabsTrigger value="invitations">Pending invitations</TabsTrigger>
        </TabsList>
        <TabsContent value="members">
          <MembersTable />
        </TabsContent>
        <TabsContent value="invitations">
          <InvitationsTable />
        </TabsContent>
      </Tabs>
      <div className="mt-8 flex justify-end">
        <LeaveOrganization />
      </div>
    </PageContainer>
  );
}
