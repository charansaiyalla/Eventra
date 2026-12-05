import {
  VENUE_FACILITIES,
  type EventLocationInput,
  type Venue,
  type VenueFacility,
} from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { Building, MapPin, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { LocationFields, type LocationErrors } from '@/features/locations/LocationFields';
import { cleanLocation, emptyLocation } from '@/features/locations/location-utils';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { getErrorMessage, normalizeApiError } from '@/lib/api/api-error';

import { FACILITY_LABELS, useRefreshVenues, useVenues, venuesApi } from '../api';

function locationFromVenue(venue: Venue): EventLocationInput {
  const l = venue.location;
  return {
    type: 'offline',
    venueName: l.venueName,
    addressLine: l.addressLine,
    area: l.area,
    city: l.city,
    stateCode: l.stateCode,
    countryCode: l.countryCode,
    postalCode: l.postalCode,
    coordinates: l.coordinates,
  };
}

function VenueDialog({ venue, onClose }: { venue: Venue | null; onClose: () => void }) {
  const org = useScopedOrganization();
  const refresh = useRefreshVenues(org.id);
  const [name, setName] = useState(venue?.name ?? '');
  const [description, setDescription] = useState(venue?.description ?? '');
  const [location, setLocation] = useState<EventLocationInput>(
    venue ? locationFromVenue(venue) : emptyLocation(),
  );
  const [capacity, setCapacity] = useState(venue?.capacity ? String(venue.capacity) : '');
  const [facilities, setFacilities] = useState<Set<VenueFacility>>(
    new Set(venue?.facilities ?? []),
  );
  const [contact, setContact] = useState({
    name: venue?.contact.name ?? '',
    email: venue?.contact.email ?? '',
    phone: venue?.contact.phone ?? '',
  });

  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        description: description.trim() || null,
        location: cleanLocation({ ...location, type: 'offline' }),
        capacity: capacity.trim() ? Number(capacity) : null,
        facilities: [...facilities],
        contact,
      };
      return venue ? venuesApi.update(org.id, venue.id, input) : venuesApi.create(org.id, input);
    },
    onSuccess: (saved) => {
      toast.success(venue ? `Saved ${saved.name}` : `Created ${saved.name}`);
      void refresh();
      onClose();
    },
  });

  const issues = (normalizeApiError(save.error).details ?? []) as {
    path?: string;
    message: string;
  }[];
  const fieldError = (path: string) =>
    Array.isArray(issues) ? issues.find((i) => i.path === path)?.message : undefined;
  const locationErrors: LocationErrors = Object.fromEntries(
    (Array.isArray(issues) ? issues : [])
      .filter((i) => i.path?.startsWith('location.'))
      .map((i) => [i.path!.slice('location.'.length), i.message]),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{venue ? `Edit ${venue.name}` : 'New venue'}</DialogTitle>
          <DialogDescription>Saved venues can be reused across your events.</DialogDescription>
        </DialogHeader>
        {save.error && <InlineAlert variant="danger">{getErrorMessage(save.error)}</InlineAlert>}
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <FormField label="Name" required error={fieldError('name')}>
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label="Description" error={fieldError('description')}>
            <Textarea
              rows={2}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </FormField>
          <LocationFields
            physicalOnly
            value={location}
            onChange={setLocation}
            errors={locationErrors}
          />
          <FormField label="Capacity" error={fieldError('capacity')}>
            <Input
              type="number"
              min={1}
              inputMode="numeric"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </FormField>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Facilities</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {VENUE_FACILITIES.map((facility) => (
                <label key={facility} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={facilities.has(facility)}
                    onCheckedChange={(on) =>
                      setFacilities((current) => {
                        const next = new Set(current);
                        if (on === true) next.add(facility);
                        else next.delete(facility);
                        return next;
                      })
                    }
                  />
                  {FACILITY_LABELS[facility]}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label="Contact name" error={fieldError('contact.name')}>
              <Input
                value={contact.name}
                onChange={(e) => setContact({ ...contact, name: e.target.value })}
              />
            </FormField>
            <FormField label="Contact email" error={fieldError('contact.email')}>
              <Input
                type="email"
                value={contact.email}
                onChange={(e) => setContact({ ...contact, email: e.target.value })}
              />
            </FormField>
            <FormField label="Contact phone" error={fieldError('contact.phone')}>
              <Input
                type="tel"
                value={contact.phone}
                onChange={(e) => setContact({ ...contact, phone: e.target.value })}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {venue ? 'Save venue' : 'Create venue'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function VenuesPage() {
  const org = useScopedOrganization();
  const { data, isPending, error, refetch } = useVenues(org.id);
  const refresh = useRefreshVenues(org.id);
  const [editing, setEditing] = useState<Venue | 'new' | null>(null);
  const manage = can(org, 'event.update');
  const onError = (e: unknown) => toast.error(getErrorMessage(e));
  const toggle = useMutation({
    mutationFn: (venue: Venue) => venuesApi.setActive(org.id, venue.id, !venue.isActive),
    onSuccess: () => void refresh(),
    onError,
  });
  const remove = useMutation({
    mutationFn: (venue: Venue) => venuesApi.remove(org.id, venue.id),
    onSuccess: () => {
      toast.success('Venue deleted');
      void refresh();
    },
    onError,
  });

  return (
    <PageContainer>
      <PageHeader
        eyebrow={org.name}
        title="Venues"
        description="Places you host events. Events copy the address, so later edits don't change past events."
        actions={
          manage && (
            <Button variant="primary" onClick={() => setEditing('new')}>
              <Plus aria-hidden /> New venue
            </Button>
          )
        }
      />
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Building}
          title="No venues yet"
          description="Save the places you use to reuse them for events."
        />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {data.items.map((venue) => (
            <li key={venue.id}>
              <Card className={venue.isActive ? '' : 'opacity-70'}>
                <CardContent className="grid gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-heading text-lg font-semibold">{venue.name}</h2>
                      <p className="flex items-start gap-1.5 text-sm text-muted">
                        <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />{' '}
                        {venue.location.formattedAddress}
                      </p>
                    </div>
                    {!venue.isActive && <Badge variant="outline">Inactive</Badge>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {venue.capacity && (
                      <Badge variant="neutral">
                        <Users className="size-3" aria-hidden />{' '}
                        {venue.capacity.toLocaleString('en-IN')}
                      </Badge>
                    )}
                    {venue.facilities.map((f) => (
                      <Badge key={f} variant="outline">
                        {FACILITY_LABELS[f]}
                      </Badge>
                    ))}
                  </div>
                  {manage && (
                    <div className="flex items-center justify-end gap-2">
                      <Switch
                        aria-label={`${venue.name} active`}
                        checked={venue.isActive}
                        onCheckedChange={() => toggle.mutate(venue)}
                      />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${venue.name}`}
                        onClick={() => setEditing(venue)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete ${venue.name}`}
                        onClick={() => remove.mutate(venue)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <VenueDialog venue={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </PageContainer>
  );
}
