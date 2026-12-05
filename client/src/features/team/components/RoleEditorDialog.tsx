import type { Organization, Permission, RoleSummary } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getErrorMessage } from '@/lib/api/api-error';

import { teamApi, useRefreshTeam, type PermissionCatalog } from '../api';

interface Props {
  organization: Organization;
  catalog: PermissionCatalog;
  role: RoleSummary | null;
  onClose: () => void;
}

/**
 * Create / edit a custom role. Permissions the caller doesn't hold are shown
 * disabled: you can only grant what you have (the API enforces the same rule).
 */
export function RoleEditorDialog({ organization, catalog, role, onClose }: Props) {
  const refresh = useRefreshTeam(organization.id);
  const held = new Set(organization.membership.permissions);
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [selected, setSelected] = useState<Set<Permission>>(new Set(role?.permissions ?? []));
  const [touched, setTouched] = useState(false);
  const describe = new Map(catalog.permissions.map((p) => [p.key, p.description]));

  const nameError = touched && name.trim().length < 2 ? 'Use at least 2 characters' : undefined;
  const permsError = touched && selected.size === 0 ? 'Choose at least one permission' : undefined;

  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        description: description.trim() || null,
        permissions: [...selected],
      };
      return role
        ? teamApi.updateRole(organization.id, role.id, input)
        : teamApi.createRole(organization.id, input);
    },
    onSuccess: (saved) => {
      toast.success(role ? `Saved ${saved.name}` : `Created ${saved.name}`);
      void refresh();
      onClose();
    },
  });

  const toggle = (permission: Permission, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(permission);
      else next.delete(permission);
      return next;
    });

  const submit = () => {
    setTouched(true);
    if (name.trim().length < 2 || selected.size === 0) return;
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{role ? `Edit ${role.name}` : 'New custom role'}</DialogTitle>
          <DialogDescription>
            Members with this role get exactly the permissions you tick.
          </DialogDescription>
        </DialogHeader>
        {save.error && <InlineAlert variant="danger">{getErrorMessage(save.error)}</InlineAlert>}
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FormField label="Name" error={nameError}>
            <Input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label="Description" description="Optional">
            <Textarea
              value={description}
              maxLength={200}
              rows={2}
              onChange={(e) => setDescription(e.target.value)}
            />
          </FormField>
          <fieldset className="grid gap-4">
            <legend className="mb-2 text-sm font-medium">Permissions</legend>
            {permsError && <p className="text-sm text-danger">{permsError}</p>}
            {catalog.groups.map((group) => (
              <div key={group.label} className="grid gap-2 rounded-card border border-border p-4">
                <p className="eyebrow">{group.label}</p>
                {group.permissions.map((permission) => {
                  const id = `perm-${permission}`;
                  const grantable = held.has(permission);
                  return (
                    <div key={permission} className="flex items-start gap-3">
                      <Checkbox
                        id={id}
                        checked={selected.has(permission)}
                        disabled={!grantable}
                        onCheckedChange={(state) => toggle(permission, state === true)}
                      />
                      <label htmlFor={id} className="grid text-sm leading-tight">
                        <span className="font-medium">{permission}</span>
                        <span className="text-muted">
                          {describe.get(permission)}
                          {!grantable && ' — you don’t hold this permission'}
                        </span>
                      </label>
                    </div>
                  );
                })}
              </div>
            ))}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {role ? 'Save role' : 'Create role'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
