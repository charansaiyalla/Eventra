import type { CookieOptions, Request, Response } from 'express';

import type { AuthConfig } from '../../config/app.config.js';

function cookieOptions(config: AuthConfig): CookieOptions {
  const { secure, sameSite, path, domain } = config.refreshCookie;
  return {
    httpOnly: true, // never readable by JavaScript
    secure,
    sameSite,
    path, // only sent to /api/v1/auth/*
    ...(domain && { domain }),
  };
}

export function setRefreshCookie(res: Response, config: AuthConfig, token: string): void {
  res.cookie(config.refreshCookie.name, token, {
    ...cookieOptions(config),
    maxAge: config.refreshTokenTtlMs,
  });
}

export function clearRefreshCookie(res: Response, config: AuthConfig): void {
  res.clearCookie(config.refreshCookie.name, cookieOptions(config));
}

export function readRefreshCookie(req: Request, config: AuthConfig): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[config.refreshCookie.name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
