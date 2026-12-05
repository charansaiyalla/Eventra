import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MailCheck } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useUrlToken } from '@/features/auth/use-url-token';
import { orgKeys } from '@/features/organizations/api';
import { getErrorMessage } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';

import { teamApi } from '../api';

/**
 * The token survives a detour through sign-in / sign-up in sessionStorage
 * (this tab only, cleared on accept), never in the URL.
 */
const STORAGE_KEY = 'eventra.pendingInvitation';
const RETURN_PATH = '/invitations/accept';

function readStored(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
function store(token: string | null) {
  try {
    if (token) sessionStorage.setItem(STORAGE_KEY, token);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the user can reopen the email link.
  }
}

export function AcceptInvitationPage() {
  const urlToken = useUrlToken();
  const token = urlToken ?? readStored();
  const status = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (urlToken) store(urlToken);
  }, [urlToken]);

  const preview = useQuery({
    queryKey: ['invitation-preview', token],
    queryFn: () => teamApi.previewInvitation(token!),
    enabled: Boolean(token),
    retry: false,
  });

  const accept = useMutation({
    mutationFn: () => teamApi.acceptInvitation(token!),
    onSuccess: async ({ organizationId }) => {
      store(null);
      await queryClient.invalidateQueries({ queryKey: orgKeys.all });
      toast.success('You joined the team');
      void navigate(`/organizer/${organizationId}`, { replace: true });
    },
  });

  if (!token) {
    return (
      <div className="grid gap-4">
        <h1 className="text-h2">Invitation link missing</h1>
        <p className="text-muted">Open the link from your invitation email again.</p>
      </div>
    );
  }
  if (preview.isPending) {
    return (
      <div role="status" className="grid justify-items-start gap-4">
        <Spinner size="lg" />
        <h1 className="text-h2">Checking your invitation…</h1>
      </div>
    );
  }
  if (preview.error) {
    return (
      <div className="grid gap-4">
        <h1 className="text-h2">This invitation can’t be used</h1>
        <InlineAlert variant="danger">{getErrorMessage(preview.error)}</InlineAlert>
        <p className="text-muted">Ask the person who invited you to send a new invitation.</p>
      </div>
    );
  }

  const inv = preview.data;
  const usable = inv.status === 'pending' && new Date(inv.expiresAt) > new Date();
  const next = encodeURIComponent(RETURN_PATH);

  return (
    <div className="grid gap-6">
      <div className="flex items-center gap-4">
        <Avatar name={inv.organization.name} src={inv.organization.logoUrl} size="lg" />
        <div>
          <p className="eyebrow">Team invitation</p>
          <h1 className="text-h2">{inv.organization.name}</h1>
        </div>
      </div>
      <p className="text-muted">
        {inv.inviterName ? `${inv.inviterName} invited` : 'You were invited'}{' '}
        <strong>{inv.emailHint}</strong> to join as{' '}
        <strong className="text-foreground">{inv.role.name}</strong>.
      </p>
      {!usable && (
        <InlineAlert variant="warning">
          This invitation is {inv.status === 'pending' ? 'expired' : inv.status}. Ask for a new one.
        </InlineAlert>
      )}
      {accept.error && <InlineAlert variant="danger">{getErrorMessage(accept.error)}</InlineAlert>}
      {usable && status === 'authenticated' && (
        <div className="grid gap-3">
          <p className="text-sm text-muted">
            Signed in as {user?.email}. The invitation must match this address.
          </p>
          <Button
            variant="primary"
            size="lg"
            loading={accept.isPending}
            onClick={() => accept.mutate()}
          >
            <MailCheck aria-hidden /> Accept invitation
          </Button>
        </div>
      )}
      {usable && status !== 'authenticated' && (
        <div className="flex flex-wrap gap-3">
          <Button asChild variant="primary" size="lg">
            <Link to={`/login?next=${next}`}>Sign in to accept</Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <Link to={`/register?next=${next}`}>Create an account</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
