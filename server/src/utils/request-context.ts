import { isIPv4, isIPv6 } from 'node:net';

import type { Request } from 'express';

export interface DeviceSummary {
  browser: string;
  os: string;
  type: 'desktop' | 'mobile' | 'tablet' | 'unknown';
}

/** Request metadata that is safe to store and show (no raw IP, no raw UA). */
export interface RequestContext {
  ipAddress: string | null;
  device: DeviceSummary;
  requestId: string;
}

/**
 * Coarsens an IP for display/audit: IPv4 keeps /24 (203.0.113.x), IPv6 keeps /48.
 * Enough to recognise "home vs. elsewhere" without storing an exact address.
 */
export function maskIp(ip: string | undefined): string | null {
  if (!ip) return null;
  const address = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIPv4(address)) return `${address.split('.').slice(0, 3).join('.')}.x`;
  if (!isIPv6(address)) return null;
  if (address === '::1') return '::1'; // loopback (local development)
  const groups = expandIPv6(address)
    .slice(0, 3)
    .map((group) => group.replace(/^0+(?=.)/, ''));
  return `${groups.join(':')}::/48`;
}

/** Expands "::" so every address has 8 groups (2001:db8::1 -> 2001:db8:0:0:0:0:0:1). */
function expandIPv6(address: string): string[] {
  const [head = '', tail = ''] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const missing = address.includes('::') ? 8 - left.length - right.length : 0;
  return [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right];
}

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/Windows NT/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

/** Small, dependency-free user-agent summary for the "active sessions" list. */
export function summarizeUserAgent(userAgent: string | undefined): DeviceSummary {
  const ua = userAgent ?? '';
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Unknown browser';
  const os = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Unknown OS';
  const type = /iPad|Tablet/.test(ua)
    ? 'tablet'
    : /Mobi|iPhone|Android/.test(ua)
      ? 'mobile'
      : ua
        ? 'desktop'
        : 'unknown';
  return { browser, os, type };
}

export function getRequestContext(req: Request): RequestContext {
  return {
    ipAddress: maskIp(req.ip),
    device: summarizeUserAgent(req.get('user-agent')),
    requestId: req.requestId,
  };
}
