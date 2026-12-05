import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/features/auth/components/PasswordInput';
import { logout } from '@/features/auth/session';
import { getErrorMessage } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';

import { accountApi } from '../api';

function DeleteAccountDialog() {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState('');
  const [confirmation, setConfirmation] = useState('');

  const request = useMutation({
    mutationFn: () =>
      accountApi.requestDeletion(
        user?.hasPassword
          ? { password: secret, confirmation: 'DELETE' }
          : { confirmEmail: secret, confirmation: 'DELETE' },
      ),
    onSuccess: async () => {
      await logout().catch(() => undefined);
      toast.success('Your account is scheduled for deletion');
      void navigate('/', { replace: true });
    },
  });

  if (!user) return null;
  const ready = confirmation === 'DELETE' && secret.length > 0;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setSecret('');
          setConfirmation('');
          request.reset();
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="destructive">Delete account…</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>Delete your account?</AlertDialogTitle>
        <AlertDialogDescription>
          You'll be signed out everywhere and won't be able to sign in. After 30 days your personal
          details are permanently removed. Tickets, payments and invoices we must keep by law are
          retained without your personal details.
        </AlertDialogDescription>
        {request.error && (
          <InlineAlert variant="danger">{getErrorMessage(request.error)}</InlineAlert>
        )}
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) request.mutate();
          }}
        >
          {user.hasPassword ? (
            <FormField label="Current password">
              <PasswordInput
                autoComplete="current-password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            </FormField>
          ) : (
            <FormField label={`Type your email (${user.email})`}>
              <Input type="email" value={secret} onChange={(e) => setSecret(e.target.value)} />
            </FormField>
          )}
          <FormField label='Type "DELETE" to confirm'>
            <Input
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              autoComplete="off"
            />
          </FormField>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="ghost">Keep my account</Button>
            </AlertDialogCancel>
            <Button
              type="submit"
              variant="destructive"
              disabled={!ready}
              loading={request.isPending}
            >
              Delete account
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function AccountSettings() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Account status</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          <Badge variant={user.status === 'active' ? 'success' : 'warning'}>{user.status}</Badge>
          <Badge variant={user.emailVerified ? 'success' : 'warning'}>
            {user.emailVerified ? 'Email verified' : 'Email not verified'}
          </Badge>
        </CardContent>
      </Card>

      <Card className="border-danger/20">
        <CardHeader>
          <CardTitle>Delete account</CardTitle>
          <CardDescription>
            Deactivates your account now and removes your personal data after 30 days. Contact
            support within that time to change your mind.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DeleteAccountDialog />
        </CardContent>
      </Card>
    </div>
  );
}
