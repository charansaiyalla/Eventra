/** Paths and words that must never become an organization's URL. */
const RESERVED = new Set([
  'admin',
  'api',
  'app',
  'auth',
  'account',
  'dashboard',
  'events',
  'help',
  'login',
  'logout',
  'new',
  'organizer',
  'organizations',
  'register',
  'settings',
  'support',
  'eventra',
  'www',
]);

/** "Café Nights & Co." -> "cafe-nights-co". Always a valid slug (never empty). */
export function slugify(input: string, fallback = 'organization'): string {
  const slug = input
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // strip accents left by NFKD
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  if (!slug) return fallback;
  return RESERVED.has(slug) ? `${slug}-org` : slug;
}

/**
 * Picks the first free variant: base, base-2, base-3, ... given the slugs that
 * already start with the base. The unique index remains the final arbiter.
 */
export function nextAvailableSlug(base: string, taken: readonly string[]): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}
