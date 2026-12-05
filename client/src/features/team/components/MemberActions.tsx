import type { Organization, TeamMember } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { Crown, MoreHorizontal, Pause, Play, Shield, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useApplyOrganization, orgApi } from '@/features/organizations/api';
import { getErrorMessage } from '@/lib/api/api-error';

import { teamApi, useRefreshTeam, useRoles } from '../api';

type Confirm = 'remove' | 'transfer' | null;

/**
 * Per-member actions. Shown only when the caller may use them (`manageable`,
 * permissions, ownership); the API enforces every rule regardless.
 */
export function MemberActions({
  organization,
  member,
}: {
  organization: Organization;
  member: TeamMember;
}) {
  const orgId = organization.id;
  const refresh = useRefreshTeam(orgId);
  const applyOrganization = useApplyOrganization();
  const { data: roles } = useRoles(orgId);
  const [roleDialog, setRoleDialog] = useState(false);
  const [roleId, setRoleId] = useState(member.role.id);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const perms = new Set(organization.membership.permissions);

  const onDone = (message: string) => () => {
    toast.success(message);
    void refresh();
  };
  const onError = (error: unknown) => toast.error(getErrorMessage(error));

  const changeRole = useMutation({
    mutationFn: () => teamApi.changeRole(orgId, member.membershipId, roleId),
    onSuccess: () => {
      setRoleDialog(false);
      onDone('Role updated')();
    },
    onError,
  });
  const suspend = useMutation({
    mutationFn: () => teamApi.suspend(orgId, member.membershipId),
    onSuccess: onDone('Member suspended'),
    onError,
  });
  const reactivate = useMutation({
    mutationFn: () => teamApi.reactivate(orgId, member.membershipId),
    onSuccess: onDone('Member reactivated'),
    onError,
  });
  const remove = useMutation({
    mutationFn: () => teamApi.remove(orgId, member.membershipId),
    onSuccess: () => {
      setConfirm(null);
      onDone('Member removed')();
    },
    onError,
  });
  const transfer = useMutation({
    mutationFn: () => teamApi.transferOwnership(orgId, member.membershipId),
    onSuccess: async () => {
      setConfirm(null);
      applyOrganization(await orgApi.get(orgId));
      onDone(`${member.user.name} is now the owner`)();
    },
    onError,
  });

  const canManage = member.manageable && perms.has('team.manage');
  const canRemove = member.manageable && perms.has('team.remove');
  const canTransfer =
    organization.membership.isOwner && !member.isSelf && member.status === 'active';
  if (!canManage && !canRemove && !canTransfer) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${member.user.name}`}>
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canManage && (
            <DropdownMenuItem onSelect={() => setRoleDialog(true)}>
              <Shield /> Change role
            </DropdownMenuItem>
          )}
          {canManage && member.status === 'active' && (
            <DropdownMenuItem onSelect={() => suspend.mutate()}>
              <Pause /> Suspend
            </DropdownMenuItem>
          )}
          {canManage && member.status === 'suspended' && (
            <DropdownMenuItem onSelect={() => reactivate.mutate()}>
              <Play /> Reactivate
            </DropdownMenuItem>
          )}
          {canTransfer && (
            <DropdownMenuItem onSelect={() => setConfirm('transfer')}>
              <Crown /> Make owner…
            </DropdownMenuItem>
          )}
          {canRemove && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setConfirm('remove')}>
                <UserMinus /> Remove from organization
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={roleDialog} onOpenChange={setRoleDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change role</DialogTitle>
            <DialogDescription>{member.user.name}'s access changes immediately.</DialogDescription>
          </DialogHeader>
          <Select value={roleId} onValueChange={setRoleId}>
            <SelectTrigger aria-label="New role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roles
                ?.filter((role) => role.assignable)
                .map((role) => (
                  <SelectItem key={role.id} value={role.id}>
                    {role.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button
              variant="primary"
              disabled={roleId === member.role.id}
              loading={changeRole.isPending}
              onClick={() => changeRole.mutate()}
            >
              Save role
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>
            {confirm === 'transfer'
              ? `Make ${member.user.name} the owner?`
              : `Remove ${member.user.name}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {confirm === 'transfer'
              ? 'They get full control, including ownership. You become an Admin and can no longer undo this yourself.'
              : 'They lose access immediately. You can invite them again later.'}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="ghost">Cancel</Button>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              loading={remove.isPending || transfer.isPending}
              onClick={() => (confirm === 'transfer' ? transfer.mutate() : remove.mutate())}
            >
              {confirm === 'transfer' ? 'Transfer ownership' : 'Remove member'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
