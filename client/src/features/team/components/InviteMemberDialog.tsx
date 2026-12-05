import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { emailField } from '@/features/auth/schemas';
import { getErrorMessage } from '@/lib/api/api-error';

import { teamApi, useRefreshTeam, useRoles } from '../api';

const schema = z.object({ email: emailField, roleId: z.string().min(1, 'Choose a role') });
type Values = z.infer<typeof schema>;

export function InviteMemberDialog({ organizationId }: { organizationId: string }) {
  const [open, setOpen] = useState(false);
  const { data: roles } = useRoles(organizationId);
  const refresh = useRefreshTeam(organizationId);
  // Only roles the caller may grant (the API re-checks).
  const assignable = roles?.filter((role) => role.assignable) ?? [];
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', roleId: '' },
  });

  const invite = useMutation({
    mutationFn: (values: Values) => teamApi.invite(organizationId, values),
    onSuccess: (invitation) => {
      toast.success(`Invitation sent to ${invitation.email}`);
      void refresh();
      form.reset();
      setOpen(false);
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) invite.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="primary">
          <UserPlus aria-hidden /> Invite member
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite a teammate</DialogTitle>
          <DialogDescription>
            They'll get an email with a link that works for this address only and expires in 7 days.
          </DialogDescription>
        </DialogHeader>
        {invite.error && (
          <InlineAlert variant="danger">{getErrorMessage(invite.error)}</InlineAlert>
        )}
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => void form.handleSubmit((values) => invite.mutate(values))(event)}
        >
          <FormField label="Email" error={form.formState.errors.email?.message}>
            <Input type="email" autoComplete="off" {...form.register('email')} />
          </FormField>
          <FormField label="Role" error={form.formState.errors.roleId?.message}>
            <Controller
              control={form.control}
              name="roleId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label="Role">
                    <SelectValue placeholder="Choose a role" />
                  </SelectTrigger>
                  <SelectContent>
                    {assignable.map((role) => (
                      <SelectItem key={role.id} value={role.id}>
                        {role.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <DialogFooter>
            <Button type="submit" variant="primary" loading={invite.isPending}>
              Send invitation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
