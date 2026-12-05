import type { Permission, RoleSummary } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { getErrorMessage } from '@/lib/api/api-error';

import { teamApi, usePermissionCatalog, useRefreshTeam, useRoles } from '../api';
import { RoleEditorDialog } from '../components/RoleEditorDialog';

function DeleteRoleDialog({
  role,
  roles,
  onClose,
}: {
  role: RoleSummary;
  roles: RoleSummary[];
  onClose: () => void;
}) {
  const org = useScopedOrganization();
  const refresh = useRefreshTeam(org.id);
  const [reassignTo, setReassignTo] = useState('');
  const targets = roles.filter((r) => r.id !== role.id && r.assignable);
  const remove = useMutation({
    mutationFn: () =>
      teamApi.deleteRole(org.id, role.id, role.memberCount > 0 ? reassignTo : undefined),
    onSuccess: ({ reassigned }) => {
      toast.success(
        reassigned > 0 ? `Role deleted; ${reassigned} member(s) moved` : 'Role deleted',
      );
      void refresh();
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete “{role.name}”?</DialogTitle>
          <DialogDescription>
            {role.memberCount > 0
              ? `${role.memberCount} member(s) hold this role. Choose the role they move to.`
              : 'No one holds this role.'}
          </DialogDescription>
        </DialogHeader>
        {remove.error && (
          <InlineAlert variant="danger">{getErrorMessage(remove.error)}</InlineAlert>
        )}
        {role.memberCount > 0 && (
          <Select value={reassignTo} onValueChange={setReassignTo}>
            <SelectTrigger aria-label="Move members to">
              <SelectValue placeholder="Move members to…" />
            </SelectTrigger>
            <SelectContent>
              {targets.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={role.memberCount > 0 && !reassignTo}
            loading={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Delete role
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RolesPage() {
  const org = useScopedOrganization();
  const roles = useRoles(org.id);
  const catalog = usePermissionCatalog(org.id);
  const [editing, setEditing] = useState<RoleSummary | 'new' | null>(null);
  const [deleting, setDeleting] = useState<RoleSummary | null>(null);
  const canManageRoles = can(org, 'role.manage');

  if (roles.isPending || catalog.isPending) return <PageLoader label="Loading roles" />;
  if (roles.error || catalog.error) {
    const error = roles.error ?? catalog.error;
    return (
      <PageContainer>
        <ErrorState
          error={error}
          onRetry={() => void Promise.all([roles.refetch(), catalog.refetch()])}
        />
      </PageContainer>
    );
  }

  const describe = new Map<Permission, string>(
    catalog.data.permissions.map((p) => [p.key, p.description]),
  );

  return (
    <PageContainer>
      <PageHeader
        eyebrow={org.name}
        title="Roles"
        description="System roles are fixed. Custom roles can combine any permissions you hold yourself."
        actions={
          canManageRoles && (
            <Button variant="primary" onClick={() => setEditing('new')}>
              <Plus aria-hidden /> New role
            </Button>
          )
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {roles.data.map((role) => (
          <Card key={role.id}>
            <CardContent className="grid gap-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 font-heading text-lg font-semibold">
                    {role.name}
                    {role.isSystem && (
                      <Badge variant="outline">
                        <Lock className="size-3" aria-hidden /> System
                      </Badge>
                    )}
                  </h2>
                  {role.description && <p className="text-sm text-muted">{role.description}</p>}
                  <p className="mt-1 text-xs text-muted">
                    {role.memberCount} member{role.memberCount === 1 ? '' : 's'} ·{' '}
                    {role.permissions.length} permissions
                  </p>
                </div>
                {canManageRoles && role.editable && (
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Edit ${role.name}`}
                      onClick={() => setEditing(role)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete ${role.name}`}
                      onClick={() => setDeleting(role)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                )}
              </div>
              <ul className="flex flex-wrap gap-1.5">
                {role.permissions.map((p) => (
                  <li key={p}>
                    <Badge variant="neutral" title={describe.get(p)}>
                      {p}
                    </Badge>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
      {editing && (
        <RoleEditorDialog
          organization={org}
          catalog={catalog.data}
          role={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <DeleteRoleDialog role={deleting} roles={roles.data} onClose={() => setDeleting(null)} />
      )}
    </PageContainer>
  );
}
