import { Plus } from 'lucide-react';
import { useNavigate } from 'react-router';

import { Avatar } from '@/components/ui/avatar';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useOrganizationStore } from '@/stores/organization-store';

import { useMyOrganizations } from '../api';

const NEW = '__new__';

/** Lists every organization the user belongs to; switching navigates to it. */
export function OrganizationSwitcher() {
  const { data: organizations, isPending } = useMyOrganizations();
  const activeId = useOrganizationStore((state) => state.activeOrganizationId);
  const navigate = useNavigate();

  if (isPending) return <Skeleton className="h-10" />;
  if (!organizations?.length) return null;

  const current = organizations.find((o) => o.id === activeId);

  return (
    <Select
      value={current?.id}
      onValueChange={(value) =>
        void navigate(value === NEW ? '/organizer/new' : `/organizer/${value}`)
      }
    >
      <SelectTrigger aria-label="Switch organization" className="h-11">
        <SelectValue placeholder="Choose an organization" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {organizations.map((org) => (
            <SelectItem key={org.id} value={org.id}>
              <span className="flex items-center gap-2">
                <Avatar
                  name={org.name}
                  src={org.logoUrl}
                  size="sm"
                  className="size-6 text-[10px]"
                />
                <span className="truncate">{org.name}</span>
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
        <SelectItem value={NEW}>
          <span className="flex items-center gap-2 text-muted">
            <Plus className="size-4" aria-hidden /> New organization
          </span>
        </SelectItem>
      </SelectContent>
    </Select>
  );
}
