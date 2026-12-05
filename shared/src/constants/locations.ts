/**
 * Location reference data. Countries are data, not code paths: adding one
 * means adding an entry here (states, postal-code pattern, default timezone
 * and currency). India is the only country enabled at launch.
 */

export const EVENT_LOCATION_TYPES = ['offline', 'online', 'hybrid'] as const;
export type EventLocationType = (typeof EVENT_LOCATION_TYPES)[number];

export interface CountryDefinition {
  /** ISO 3166-1 alpha-2. */
  code: string;
  name: string;
  currency: string;
  defaultTimezone: string;
  /** Source of a RegExp (no flags) a postal code must match. */
  postalCodePattern: string;
  postalCodeLabel: string;
  /** States / union territories; ISO 3166-2 subdivision suffixes as codes. */
  states: readonly { code: string; name: string }[];
}

const INDIA_STATES = [
  ['AN', 'Andaman and Nicobar Islands'],
  ['AP', 'Andhra Pradesh'],
  ['AR', 'Arunachal Pradesh'],
  ['AS', 'Assam'],
  ['BR', 'Bihar'],
  ['CH', 'Chandigarh'],
  ['CT', 'Chhattisgarh'],
  ['DH', 'Dadra and Nagar Haveli and Daman and Diu'],
  ['DL', 'Delhi'],
  ['GA', 'Goa'],
  ['GJ', 'Gujarat'],
  ['HR', 'Haryana'],
  ['HP', 'Himachal Pradesh'],
  ['JK', 'Jammu and Kashmir'],
  ['JH', 'Jharkhand'],
  ['KA', 'Karnataka'],
  ['KL', 'Kerala'],
  ['LA', 'Ladakh'],
  ['LD', 'Lakshadweep'],
  ['MP', 'Madhya Pradesh'],
  ['MH', 'Maharashtra'],
  ['MN', 'Manipur'],
  ['ML', 'Meghalaya'],
  ['MZ', 'Mizoram'],
  ['NL', 'Nagaland'],
  ['OR', 'Odisha'],
  ['PY', 'Puducherry'],
  ['PB', 'Punjab'],
  ['RJ', 'Rajasthan'],
  ['SK', 'Sikkim'],
  ['TN', 'Tamil Nadu'],
  ['TG', 'Telangana'],
  ['TR', 'Tripura'],
  ['UP', 'Uttar Pradesh'],
  ['UT', 'Uttarakhand'],
  ['WB', 'West Bengal'],
] as const;

export const SUPPORTED_COUNTRIES: readonly CountryDefinition[] = [
  {
    code: 'IN',
    name: 'India',
    currency: 'INR',
    defaultTimezone: 'Asia/Kolkata',
    postalCodePattern: '^[1-9][0-9]{5}$',
    postalCodeLabel: 'PIN code',
    states: INDIA_STATES.map(([code, name]) => ({ code, name })),
  },
];

export const DEFAULT_COUNTRY_CODE = 'IN';

export function findCountry(code: string | null | undefined): CountryDefinition | undefined {
  if (!code) return undefined;
  const upper = code.toUpperCase();
  return SUPPORTED_COUNTRIES.find((country) => country.code === upper);
}

/** Lowercase, accent-free, hyphenated key used to match cities ("Navi Mumbai" -> "navi-mumbai"). */
export function cityKey(city: string): string {
  return city
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Facilities a venue can list (the client renders labels; the API validates keys). */
export const VENUE_FACILITIES = [
  'parking',
  'wheelchair_access',
  'restrooms',
  'food_court',
  'bar',
  'air_conditioning',
  'wifi',
  'cloakroom',
  'first_aid',
  'seating',
  'stage',
  'sound_system',
  'outdoor',
  'family_friendly',
] as const;
export type VenueFacility = (typeof VENUE_FACILITIES)[number];
