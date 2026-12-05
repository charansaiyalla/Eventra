import type { EventLocationInput } from '@eventra/shared';
import { MapPin } from 'lucide-react';

import { FormField } from '@/components/ui/form-field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import { useVenues } from './api';

const CUSTOM = '__custom__';

/**
 * Chooses a saved venue (fills the address and sets `venueId`) or a one-off
 * custom location. The API re-resolves the venue and snapshots its address.
 */
export function VenuePicker({
  organizationId,
  value,
  onChange,
  disabled,
}: {
  organizationId: string;
  value: EventLocationInput;
  onChange: (value: EventLocationInput) => void;
  disabled?: boolean;
}) {
  const { data } = useVenues(organizationId, true);
  const venues = data?.items ?? [];
  const selected = venues.find((v) => v.id === value.venueId);
  if (venues.length === 0 && !value.venueId) return null;

  return (
    <div className="grid gap-3">
      <FormField label="Venue">
        <Select
          value={value.venueId ?? CUSTOM}
          disabled={disabled}
          onValueChange={(id) => {
            if (id === CUSTOM) {
              onChange({ ...value, venueId: null });
              return;
            }
            const venue = venues.find((v) => v.id === id);
            if (!venue) return;
            const l = venue.location;
            onChange({
              ...value,
              venueId: venue.id,
              venueName: venue.name,
              addressLine: l.addressLine,
              area: l.area,
              city: l.city,
              stateCode: l.stateCode,
              countryCode: l.countryCode,
              postalCode: l.postalCode,
              coordinates: l.coordinates,
            });
          }}
        >
          <SelectTrigger aria-label="Venue">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CUSTOM}>Custom location</SelectItem>
            {venues.map((v) => (
              <SelectItem key={v.id} value={v.id}>
                {v.name}
              </SelectItem>
            ))}
            {value.venueId && !selected && (
              <SelectItem value={value.venueId}>{value.venueName ?? 'Saved venue'}</SelectItem>
            )}
          </SelectContent>
        </Select>
      </FormField>
      {value.venueId && (
        <p className="flex items-start gap-2 rounded-card border border-border p-3 text-sm text-muted">
          <MapPin className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
          {selected?.location.formattedAddress ?? 'The saved venue address will be used.'}
        </p>
      )}
    </div>
  );
}
