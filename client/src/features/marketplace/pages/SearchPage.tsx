import {
  formatPaise,
  parseRupeesToPaise,
  type DiscoveryFilters,
  type EventSort,
} from '@eventra/shared';
import { CalendarSearch, Search, SlidersHorizontal, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { PageContainer } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { usePublicCategories } from '@/features/catalog/api';
import { useWishlistStatus } from '@/features/customer/api';
import { WishlistButton } from '@/features/customer/WishlistButton';
import { cn } from '@/lib/utils';

import { useEventSearch, useMarketplaceCities } from '../api';
import { EventCard } from '../EventCard';
import { FILTER_KEYS, datePreset, filtersFromParams, paramsFromFilters } from '../search-params';

const SORTS: { value: EventSort; label: string }[] = [
  { value: 'relevance', label: 'Best match' },
  { value: 'upcoming', label: 'Soonest' },
  { value: 'recent', label: 'Recently added' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
];
const ANY = '__any__';
const TYPE_LABELS = { offline: 'In person', online: 'Online', hybrid: 'Hybrid' } as const;

type Patch = Partial<Record<keyof DiscoveryFilters, string | number | boolean | undefined>>;

function FilterPanel({
  filters,
  update,
}: {
  filters: DiscoveryFilters;
  update: (patch: Patch) => void;
}) {
  const categories = usePublicCategories();
  const cities = useMarketplaceCities();
  const [city, setCity] = useState(filters.city ?? '');
  const [minPrice, setMinPrice] = useState(
    filters.minPrice !== undefined ? String(filters.minPrice / 100) : '',
  );
  const [maxPrice, setMaxPrice] = useState(
    filters.maxPrice !== undefined ? String(filters.maxPrice / 100) : '',
  );

  const applyPrices = () => {
    const min = minPrice.trim() ? parseRupeesToPaise(minPrice) : undefined;
    const max = maxPrice.trim() ? parseRupeesToPaise(maxPrice) : undefined;
    update({ minPrice: min ?? undefined, maxPrice: max ?? undefined, free: undefined });
  };
  const presetActive = (preset: 'today' | 'weekend' | 'week') => {
    const p = datePreset(preset);
    return filters.from === p.from && filters.to === p.to;
  };

  return (
    <div className="grid gap-6">
      <fieldset className="grid gap-2">
        <legend className="eyebrow mb-2">Category</legend>
        <Select
          value={filters.category ?? ANY}
          onValueChange={(value) => update({ category: value === ANY ? undefined : value })}
        >
          <SelectTrigger aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>All categories</SelectItem>
            {(categories.data ?? []).flatMap((c) => [
              <SelectItem key={c.id} value={c.slug}>
                {c.name}
              </SelectItem>,
              ...c.children.map((child) => (
                <SelectItem key={child.id} value={child.slug}>
                  {`${c.name} › ${child.name}`}
                </SelectItem>
              )),
            ])}
          </SelectContent>
        </Select>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="eyebrow mb-2">City</legend>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            update({ city: city.trim() || undefined });
          }}
        >
          <Input
            aria-label="City"
            list="city-options"
            placeholder="Any city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
          <Button type="submit" variant="outline">
            Set
          </Button>
        </form>
        <datalist id="city-options">
          {(cities.data ?? []).map((c) => (
            <option key={c.cityKey} value={c.city} />
          ))}
        </datalist>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="eyebrow mb-2">Date</legend>
        <div className="flex flex-wrap gap-2">
          {(['today', 'weekend', 'week'] as const).map((preset) => (
            <Button
              key={preset}
              type="button"
              size="sm"
              variant={presetActive(preset) ? 'primary' : 'outline'}
              aria-pressed={presetActive(preset)}
              onClick={() =>
                update(
                  presetActive(preset) ? { from: undefined, to: undefined } : datePreset(preset),
                )
              }
            >
              {preset === 'today' ? 'Today' : preset === 'weekend' ? 'This weekend' : 'Next 7 days'}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs text-muted">
            From
            <Input
              type="date"
              value={filters.from ?? ''}
              onChange={(e) => update({ from: e.target.value || undefined })}
            />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            To
            <Input
              type="date"
              value={filters.to ?? ''}
              min={filters.from}
              onChange={(e) => update({ to: e.target.value || undefined })}
            />
          </label>
        </div>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="eyebrow mb-2">Format</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(TYPE_LABELS) as (keyof typeof TYPE_LABELS)[]).map((type) => (
            <Button
              key={type}
              type="button"
              size="sm"
              variant={filters.type === type ? 'primary' : 'outline'}
              aria-pressed={filters.type === type}
              onClick={() => update({ type: filters.type === type ? undefined : type })}
            >
              {TYPE_LABELS[type]}
            </Button>
          ))}
        </div>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="eyebrow mb-2">Price</legend>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={filters.free === true ? 'primary' : 'outline'}
            aria-pressed={filters.free === true}
            onClick={() =>
              update({
                free: filters.free === true ? undefined : true,
                minPrice: undefined,
                maxPrice: undefined,
              })
            }
          >
            Free
          </Button>
          <Button
            type="button"
            size="sm"
            variant={filters.free === false ? 'primary' : 'outline'}
            aria-pressed={filters.free === false}
            onClick={() => update({ free: filters.free === false ? undefined : false })}
          >
            Paid
          </Button>
        </div>
        <form
          className="grid grid-cols-[1fr_1fr_auto] items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            applyPrices();
          }}
        >
          <label className="grid gap-1 text-xs text-muted">
            Min ₹
            <Input
              inputMode="decimal"
              value={minPrice}
              onChange={(e) => setMinPrice(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Max ₹
            <Input
              inputMode="decimal"
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
            />
          </label>
          <Button type="submit" variant="outline">
            Apply
          </Button>
        </form>
      </fieldset>

      <div className="grid gap-3">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={filters.available === true}
            onCheckedChange={(on) => update({ available: on === true || undefined })}
          />
          Tickets available
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={filters.featured === true}
            onCheckedChange={(on) => update({ featured: on === true || undefined })}
          />
          Featured only
        </label>
      </div>
    </div>
  );
}

/** Keyed by the URL's `q`, so it resets when the query changes elsewhere (chips, back button). */
function SearchBox({ initial, onSearch }: { initial: string; onSearch: (value: string) => void }) {
  const [q, setQ] = useState(initial);
  return (
    <form
      role="search"
      className="flex max-w-2xl gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(q.trim());
      }}
    >
      <div className="relative flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <Input
          aria-label="Search events"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search events"
          className="pl-9"
        />
      </div>
      <Button type="submit" variant="primary">
        Search
      </Button>
    </form>
  );
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const { data, isPending, error, refetch, isPlaceholderData } = useEventSearch(filters);
  const saved = useWishlistStatus(data?.items.map((event) => event.id) ?? []);
  const categories = usePublicCategories();
  const [mobileFilters, setMobileFilters] = useState(false);

  /** Any filter change resets to page 1. */
  const update = (patch: Patch) => {
    const next = { ...filters, page: 1 } as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) next[key] = value;
    setParams(paramsFromFilters(next));
  };
  const setPage = (page: number) => {
    setParams(paramsFromFilters({ ...filters, page }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const categoryName = (slug: string) =>
    categories.data?.flatMap((c) => [c, ...c.children]).find((c) => c.slug === slug)?.name ?? slug;
  const chips: { key: keyof DiscoveryFilters | 'dates' | 'price'; label: string; clear: Patch }[] =
    [];
  if (filters.q) chips.push({ key: 'q', label: `“${filters.q}”`, clear: { q: undefined } });
  if (filters.category)
    chips.push({
      key: 'category',
      label: categoryName(filters.category),
      clear: { category: undefined },
    });
  if (filters.city) chips.push({ key: 'city', label: filters.city, clear: { city: undefined } });
  if (filters.from || filters.to)
    chips.push({
      key: 'dates',
      label: `${filters.from ?? '…'} → ${filters.to ?? '…'}`,
      clear: { from: undefined, to: undefined },
    });
  if (filters.type)
    chips.push({ key: 'type', label: TYPE_LABELS[filters.type], clear: { type: undefined } });
  if (filters.free === true) chips.push({ key: 'free', label: 'Free', clear: { free: undefined } });
  if (filters.free === false)
    chips.push({ key: 'free', label: 'Paid', clear: { free: undefined } });
  if (filters.minPrice !== undefined || filters.maxPrice !== undefined)
    chips.push({
      key: 'price',
      label: `${filters.minPrice !== undefined ? formatPaise(filters.minPrice) : '₹0'} – ${filters.maxPrice !== undefined ? formatPaise(filters.maxPrice) : 'any'}`,
      clear: { minPrice: undefined, maxPrice: undefined },
    });
  if (filters.available)
    chips.push({ key: 'available', label: 'Available', clear: { available: undefined } });
  if (filters.featured)
    chips.push({ key: 'featured', label: 'Featured', clear: { featured: undefined } });
  const clearAll = Object.fromEntries(FILTER_KEYS.map((key) => [key, undefined])) as Patch;
  const sort = filters.sort ?? (filters.q ? 'relevance' : 'upcoming');

  return (
    <PageContainer>
      <div className="mb-8 grid gap-6">
        <div>
          <p className="eyebrow mb-3">Explore</p>
          <h1 className="text-h1">Find your next event</h1>
        </div>
        <SearchBox
          key={filters.q ?? ''}
          initial={filters.q ?? ''}
          onSearch={(value) => update({ q: value || undefined, sort: undefined })}
        />
      </div>

      <div className="grid gap-8 lg:grid-cols-[17rem_1fr]">
        <aside aria-label="Filters" className="hidden lg:block">
          <FilterPanel key={params.toString()} filters={filters} update={update} />
        </aside>

        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted" aria-live="polite">
              {data
                ? `${data.pagination.totalItems} event${data.pagination.totalItems === 1 ? '' : 's'}`
                : 'Searching…'}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="lg:hidden"
                onClick={() => setMobileFilters(true)}
              >
                <SlidersHorizontal aria-hidden /> Filters
                {chips.length > 0 ? ` (${chips.length})` : ''}
              </Button>
              <Select value={sort} onValueChange={(value) => update({ sort: value })}>
                <SelectTrigger aria-label="Sort by" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORTS.filter((s) => s.value !== 'relevance' || filters.q).map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {chips.length > 0 && (
            <div className="mb-6 flex flex-wrap items-center gap-2">
              {chips.map((chip) => (
                <Badge key={chip.key} variant="accent" className="gap-1.5">
                  {chip.label}
                  <button
                    type="button"
                    aria-label={`Remove filter ${chip.label}`}
                    onClick={() => update(chip.clear)}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </Badge>
              ))}
              <Button variant="link" size="sm" onClick={() => update(clearAll)}>
                Clear all
              </Button>
            </div>
          )}

          {isPending ? (
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-80" />
              ))}
            </div>
          ) : error ? (
            <ErrorState error={error} onRetry={() => void refetch()} />
          ) : data.items.length === 0 ? (
            <EmptyState
              icon={CalendarSearch}
              title="No events match"
              description="Try fewer filters or a different search."
              action={
                chips.length > 0 ? (
                  <Button variant="outline" onClick={() => update(clearAll)}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div
                className={cn(
                  'grid gap-5 sm:grid-cols-2 xl:grid-cols-3',
                  isPlaceholderData && 'opacity-60',
                )}
              >
                {data.items.map((event) => (
                  <EventCard
                    key={event.id}
                    event={event}
                    action={
                      <WishlistButton
                        variant="overlay"
                        eventId={event.id}
                        eventTitle={event.title}
                        saved={saved.data?.has(event.id) ?? false}
                      />
                    }
                  />
                ))}
              </div>
              <Pagination
                className="mt-8"
                page={data.pagination.page}
                totalPages={Math.min(100, data.pagination.totalPages)}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      </div>

      <Dialog open={mobileFilters} onOpenChange={setMobileFilters}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Filters</DialogTitle>
          </DialogHeader>
          <FilterPanel key={params.toString()} filters={filters} update={update} />
          <Button variant="primary" onClick={() => setMobileFilters(false)}>
            Show {data?.pagination.totalItems ?? ''} results
          </Button>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
