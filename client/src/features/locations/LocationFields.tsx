import {
  DEFAULT_COUNTRY_CODE,
  EVENT_LOCATION_TYPES,
  SUPPORTED_COUNTRIES,
  findCountry,
  type EventLocationInput,
  type EventLocationType,
} from '@eventra/shared';
import { Globe, MapPin, MonitorSmartphone } from 'lucide-react';
import type { ReactNode } from 'react';

import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

const TYPE_META: Record<EventLocationType, { label: string; icon: typeof MapPin; hint: string }> = {
  offline: { label: 'In person', icon: MapPin, hint: 'At a venue' },
  online: { label: 'Online', icon: MonitorSmartphone, hint: 'Streamed or virtual' },
  hybrid: { label: 'Hybrid', icon: Globe, hint: 'Venue + online' },
};

export type LocationErrors = Partial<Record<keyof EventLocationInput, string>>;

interface Props {
  value: EventLocationInput;
  onChange: (value: EventLocationInput) => void;
  errors?: LocationErrors;
  /** Hide the online/offline/hybrid picker (e.g. venues are always physical). */
  physicalOnly?: boolean;
  disabled?: boolean;
  /** Rendered between the type picker and the address (e.g. a saved-venue picker). */
  beforeAddress?: ReactNode;
  /** Hide the address fields (a saved venue supplies them). */
  hideAddress?: boolean;
}

/**
 * Reusable, controlled location editor. Countries and states come from shared
 * reference data; the API re-validates and normalizes everything. Coordinates
 * are optional and never guessed.
 */
export function LocationFields({
  value,
  onChange,
  errors = {},
  physicalOnly = false,
  disabled,
  beforeAddress,
  hideAddress = false,
}: Props) {
  const set = (patch: Partial<EventLocationInput>) => onChange({ ...value, ...patch });
  const country = findCountry(value.countryCode ?? DEFAULT_COUNTRY_CODE);
  const physical = physicalOnly || value.type !== 'online';
  const coords = value.coordinates;

  const setCoordinate = (key: 'latitude' | 'longitude', raw: string) => {
    const other = key === 'latitude' ? 'longitude' : 'latitude';
    const parsed = raw.trim() === '' ? null : Number(raw);
    const next = {
      latitude: coords?.latitude ?? NaN,
      longitude: coords?.longitude ?? NaN,
      [key]: parsed ?? NaN,
    };
    // Both empty clears; otherwise keep what's typed (the API validates ranges).
    if (parsed === null && (coords?.[other] === undefined || Number.isNaN(coords[other]))) {
      set({ coordinates: null });
    } else {
      set({ coordinates: next });
    }
  };

  return (
    <div className="grid gap-5">
      {!physicalOnly && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Where does it happen?</legend>
          <div role="radiogroup" className="grid gap-3 sm:grid-cols-3">
            {EVENT_LOCATION_TYPES.map((type) => {
              const meta = TYPE_META[type];
              const selected = value.type === type;
              return (
                <button
                  key={type}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={disabled}
                  onClick={() => set({ type })}
                  className={cn(
                    'flex items-center gap-3 rounded-card border p-4 text-left transition-colors',
                    selected
                      ? 'border-accent bg-accent-soft'
                      : 'border-border hover:border-border-strong',
                  )}
                >
                  <meta.icon
                    className={cn('size-5', selected ? 'text-accent' : 'text-muted')}
                    aria-hidden
                  />
                  <span className="grid">
                    <span className="font-medium">{meta.label}</span>
                    <span className="text-xs text-muted">{meta.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      {physical && beforeAddress}

      {physical && !hideAddress && (
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField label="Venue name" error={errors.venueName} className="sm:col-span-2">
            <Input
              value={value.venueName ?? ''}
              disabled={disabled}
              maxLength={120}
              onChange={(e) => set({ venueName: e.target.value })}
            />
          </FormField>
          <FormField label="Street address" error={errors.addressLine} className="sm:col-span-2">
            <Input
              value={value.addressLine ?? ''}
              disabled={disabled}
              maxLength={200}
              autoComplete="street-address"
              onChange={(e) => set({ addressLine: e.target.value })}
            />
          </FormField>
          <FormField label="Area / locality" error={errors.area}>
            <Input
              value={value.area ?? ''}
              disabled={disabled}
              maxLength={80}
              onChange={(e) => set({ area: e.target.value })}
            />
          </FormField>
          <FormField label="City" required error={errors.city}>
            <Input
              value={value.city ?? ''}
              disabled={disabled}
              maxLength={80}
              autoComplete="address-level2"
              onChange={(e) => set({ city: e.target.value })}
            />
          </FormField>
          <FormField label="Country" error={errors.countryCode}>
            <Select
              value={value.countryCode ?? DEFAULT_COUNTRY_CODE}
              disabled={disabled}
              onValueChange={(code) => set({ countryCode: code, stateCode: null })}
            >
              <SelectTrigger aria-label="Country">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUPPORTED_COUNTRIES.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="State" error={errors.stateCode}>
            <Select
              value={value.stateCode ?? ''}
              disabled={disabled}
              onValueChange={(code) => set({ stateCode: code })}
            >
              <SelectTrigger aria-label="State">
                <SelectValue placeholder="Choose a state" />
              </SelectTrigger>
              <SelectContent>
                {country?.states.map((s) => (
                  <SelectItem key={s.code} value={s.code}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={country?.postalCodeLabel ?? 'Postal code'} error={errors.postalCode}>
            <Input
              value={value.postalCode ?? ''}
              disabled={disabled}
              inputMode="numeric"
              maxLength={12}
              autoComplete="postal-code"
              onChange={(e) => set({ postalCode: e.target.value })}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Latitude" description="Optional" error={errors.coordinates}>
              <Input
                type="number"
                step="any"
                disabled={disabled}
                value={coords && !Number.isNaN(coords.latitude) ? coords.latitude : ''}
                onChange={(e) => setCoordinate('latitude', e.target.value)}
              />
            </FormField>
            <FormField label="Longitude" description="Optional">
              <Input
                type="number"
                step="any"
                disabled={disabled}
                value={coords && !Number.isNaN(coords.longitude) ? coords.longitude : ''}
                onChange={(e) => setCoordinate('longitude', e.target.value)}
              />
            </FormField>
          </div>
        </div>
      )}

      {!physicalOnly && value.type !== 'offline' && (
        <FormField
          label="Online platform"
          description="Shown publicly, e.g. “YouTube Live”. Join links are shared with attendees only."
          error={errors.onlinePlatform}
        >
          <Input
            value={value.onlinePlatform ?? ''}
            disabled={disabled}
            maxLength={60}
            onChange={(e) => set({ onlinePlatform: e.target.value })}
          />
        </FormField>
      )}
    </div>
  );
}
