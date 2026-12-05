import type { SessionSummary } from '@eventra/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, Smartphone, Tablet } from 'lucide-react';
import { toast } from 'sonner';

import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { authApi } from '@/features/auth/api';
import { getErrorMessage } from '@/lib/api/api-error';
import { timeAgo } from '@/lib/time';

import { accountKeys } from '../api';

const deviceIcon = {
  mobile: Smartphone,
  tablet: Tablet,
  desktop: Laptop,
  unknown: Laptop,
} as const;

function SessionRow({
  session,
  onRevoke,
  revoking,
}: {
  session: SessionSummary;
  onRevoke: () => void;
  revoking: boolean;
}) {
  const Icon = deviceIcon[session.device.type];
  return (
    <li className="flex flex-wrap items-center gap-4 py-4">
      <span className="grid size-10 place-items-center rounded-full bg-white/5 text-muted">
        <Icon className="size-4.5" aria-hidden />
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {session.device.browser} on {session.device.os}
          {session.current && <Badge variant="accent">This device</Badge>}
        </p>
        <p className="text-xs text-muted">
          {session.authMethod === 'google' ? 'Google' : 'Password'} · signed in{' '}
          {timeAgo(session.createdAt)} · last active {timeAgo(session.lastUsedAt)}
          {session.ipAddress && ` · ${session.ipAddress}`}
        </p>
      </div>
      {!session.current && (
        <Button variant="ghost" size="sm" onClick={onRevoke} loading={revoking}>
          Sign out
        </Button>
      )}
    </li>
  );
}

export function SessionsSettings() {
  const queryClient = useQueryClient();
  const sessions = useQuery({
    queryKey: accountKeys.sessions,
    queryFn: ({ signal }) => authApi.sessions(signal),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: accountKeys.sessions });

  const revoke = useMutation({
    mutationFn: (sessionId: string) => authApi.revokeSession(sessionId),
    onSuccess: () => {
      toast.success('Device signed out');
      refresh();
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });
  const revokeOthers = useMutation({
    mutationFn: () => authApi.revokeOtherSessions(),
    onSuccess: ({ revoked }) => {
      toast.success(
        revoked
          ? `Signed out of ${revoked} other device${revoked === 1 ? '' : 's'}`
          : 'No other devices',
      );
      refresh();
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const others = sessions.data?.filter((s) => !s.current).length ?? 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Where you're signed in</CardTitle>
        <CardDescription>
          Sign out of any device you don't recognise. Locations are approximate.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {sessions.isPending && (
          <div className="grid gap-4">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        )}
        {sessions.error && (
          <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
        )}
        {sessions.data && sessions.data.length === 0 && <EmptyState title="No active sessions" />}
        {sessions.data && sessions.data.length > 0 && (
          <>
            <ul className="divide-y divide-border">
              {sessions.data.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  onRevoke={() => revoke.mutate(session.id)}
                  revoking={revoke.isPending && revoke.variables === session.id}
                />
              ))}
            </ul>
            {others > 0 && (
              <Button
                variant="outline"
                className="mt-4"
                onClick={() => revokeOthers.mutate()}
                loading={revokeOthers.isPending}
              >
                Sign out of all other devices
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
