import { createHmac, randomBytes } from 'node:crypto';

import { API_PREFIX } from '@eventra/shared';

import { env, type Env } from './env.js';

/**
 * Application settings derived from the validated environment. `createApp`
 * receives this object explicitly, so tests can build variations of it
 * without touching `process.env`.
 */
export interface AppConfig {
  nodeEnv: Env['NODE_ENV'];
  isProduction: boolean;
  serviceName: string;
  port: number;
  apiPrefix: string;
  clientUrl: string;
  /** Express `trust proxy` hop count. 0 disables it. */
  trustProxy: number;
  /** Maximum accepted JSON body size. */
  bodyLimit: string;
  rateLimit: {
    windowMs: number;
    max: number;
  };
  shutdownTimeoutMs: number;
  /** Include stack traces and internal error messages in error responses. */
  exposeErrorDetails: boolean;
  /** Mount the `/examples` validation/error demo routes. */
  enableExampleRoutes: boolean;
  auth: AuthConfig;
  email: EmailConfig;
  google: { clientId?: string };
  /** Cloudinary, enabled only when all three credentials are configured. */
  media: { cloudinary?: { cloudName: string; apiKey: string; apiSecret: string } };
  commerce: CommerceConfig;
  /** Razorpay: payments are enabled only when key id and secret are configured. */
  payments: { razorpay?: { keyId: string; keySecret: string; webhookSecret?: string } };
  tickets: TicketsConfig;
  /** Organizer finance reporting. Fees are reported only when configured. */
  finance: { platformFeeBps: number | null };
  ai: AiConfig;
  supportEmail: string | null;
}

export interface AiConfig {
  /** null when AI is not configured (features answer AI_NOT_CONFIGURED; fallbacks still work). */
  provider: { name: 'anthropic'; apiKey: string; model: string; baseUrl?: string } | null;
  timeoutMs: number;
  userDailyLimit: number;
  orgDailyLimit: number;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
}

export interface TicketsConfig {
  /** HMAC key deriving each ticket's QR credential from its stored nonce. */
  credentialSecret: string;
  /** True when the key was derived/generated because TICKET_QR_SECRET is unset (non-production). */
  derivedSecret: boolean;
}

export interface CommerceConfig {
  /** Reservation hold time, in milliseconds. */
  reservationTtlMs: number;
  /** Checkout tax in basis points (0 = tax-inclusive prices). */
  taxBps: number;
}

export interface AuthConfig {
  accessTokenSecret: string;
  /** HMAC key used to hash refresh, verification and reset tokens before storage. */
  tokenHashSecret: string;
  /** True when secrets were generated at startup (development only). */
  ephemeralSecrets: boolean;
  accessTokenTtlSeconds: number;
  refreshTokenTtlMs: number;
  issuer: string;
  audience: string;
  refreshCookie: {
    name: string;
    /** Only sent to the auth endpoints that need it. */
    path: string;
    secure: boolean;
    sameSite: 'strict' | 'lax' | 'none';
    domain?: string;
  };
  emailVerificationTtlMs: number;
  passwordResetTtlMs: number;
  emailChangeTtlMs: number;
  /** A refresh token reused within this window after rotation is treated as a race, not theft. */
  refreshReuseGraceMs: number;
  lockout: { maxFailedAttempts: number; lockDurationMs: number };
  /** Per-route limits for sensitive endpoints; disabled only in tests that need it. */
  rateLimitsEnabled: boolean;
}

export interface EmailConfig {
  from: string;
  resendApiKey?: string;
  delivery: 'queue' | 'direct';
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function buildAppConfig(source: Env): AppConfig {
  const isProduction = source.NODE_ENV === 'production';

  return {
    nodeEnv: source.NODE_ENV,
    isProduction,
    serviceName: 'eventra-api',
    port: source.PORT,
    apiPrefix: API_PREFIX,
    // CORS compares exact origins, so drop any trailing slash from the URL.
    clientUrl: new URL(source.CLIENT_URL).origin,
    trustProxy: source.TRUST_PROXY,
    bodyLimit: '100kb',
    rateLimit: {
      windowMs: source.RATE_LIMIT_WINDOW_MS,
      max: source.RATE_LIMIT_MAX,
    },
    shutdownTimeoutMs: source.SHUTDOWN_TIMEOUT_MS,
    exposeErrorDetails: !isProduction,
    enableExampleRoutes: !isProduction,
    auth: buildAuthConfig(source, isProduction),
    email: {
      from: source.EMAIL_FROM ?? 'Eventra <no-reply@eventra.local>',
      resendApiKey: source.RESEND_API_KEY,
      delivery: source.EMAIL_DELIVERY,
    },
    google: { clientId: source.GOOGLE_CLIENT_ID },
    payments: {
      razorpay:
        source.RAZORPAY_KEY_ID && source.RAZORPAY_KEY_SECRET
          ? {
              keyId: source.RAZORPAY_KEY_ID,
              keySecret: source.RAZORPAY_KEY_SECRET,
              ...(source.RAZORPAY_WEBHOOK_SECRET && {
                webhookSecret: source.RAZORPAY_WEBHOOK_SECRET,
              }),
            }
          : undefined,
    },
    tickets: buildTicketsConfig(source),
    finance: { platformFeeBps: source.PLATFORM_FEE_BPS ?? null },
    ai: {
      provider:
        source.AI_PROVIDER === 'anthropic' && source.AI_API_KEY
          ? {
              name: 'anthropic',
              apiKey: source.AI_API_KEY,
              model: source.AI_MODEL,
              ...(source.AI_BASE_URL && { baseUrl: source.AI_BASE_URL }),
            }
          : null,
      timeoutMs: source.AI_TIMEOUT_MS,
      userDailyLimit: source.AI_USER_DAILY_LIMIT,
      orgDailyLimit: source.AI_ORG_DAILY_LIMIT,
      inputUsdPerMTok: source.AI_INPUT_USD_PER_MTOK,
      outputUsdPerMTok: source.AI_OUTPUT_USD_PER_MTOK,
    },
    supportEmail: source.SUPPORT_EMAIL ?? null,
    commerce: {
      reservationTtlMs: source.RESERVATION_TTL_MINUTES * 60_000,
      taxBps: source.BOOKING_TAX_BPS,
    },
    media: {
      cloudinary:
        source.CLOUDINARY_CLOUD_NAME && source.CLOUDINARY_API_KEY && source.CLOUDINARY_API_SECRET
          ? {
              cloudName: source.CLOUDINARY_CLOUD_NAME,
              apiKey: source.CLOUDINARY_API_KEY,
              apiSecret: source.CLOUDINARY_API_SECRET,
            }
          : undefined,
    },
  };
}

function buildTicketsConfig(source: Env): TicketsConfig {
  if (source.TICKET_QR_SECRET)
    return { credentialSecret: source.TICKET_QR_SECRET, derivedSecret: false };
  // Development: derive a stable key from the refresh secret so QR codes keep
  // scanning across restarts; with no secrets at all, tickets issued before a
  // restart stop scanning (production requires TICKET_QR_SECRET).
  const base = source.JWT_REFRESH_SECRET ?? randomBytes(48).toString('base64url');
  return {
    credentialSecret: createHmac('sha256', base).update('eventra-ticket-qr-v1').digest('base64url'),
    derivedSecret: true,
  };
}

function buildAuthConfig(source: Env, isProduction: boolean): AuthConfig {
  // Production requires both secrets (enforced in env.ts). Elsewhere, missing
  // secrets are generated per process: sessions end on restart, which is fine
  // locally and never silently weakens production.
  const ephemeralSecrets = !source.JWT_ACCESS_SECRET || !source.JWT_REFRESH_SECRET;
  const sameSite = source.REFRESH_COOKIE_SAMESITE;

  return {
    accessTokenSecret: source.JWT_ACCESS_SECRET ?? randomBytes(48).toString('base64url'),
    tokenHashSecret: source.JWT_REFRESH_SECRET ?? randomBytes(48).toString('base64url'),
    ephemeralSecrets,
    accessTokenTtlSeconds: source.ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtlMs: source.REFRESH_TOKEN_TTL_DAYS * DAY,
    issuer: 'eventra-api',
    audience: 'eventra-web',
    refreshCookie: {
      name: 'eventra_rt',
      path: `${API_PREFIX}/auth`,
      // SameSite=None is only honoured on Secure cookies.
      secure: isProduction || sameSite === 'none',
      sameSite,
      ...(source.COOKIE_DOMAIN && { domain: source.COOKIE_DOMAIN }),
    },
    emailVerificationTtlMs: 24 * HOUR,
    passwordResetTtlMs: 30 * MINUTE,
    emailChangeTtlMs: HOUR,
    refreshReuseGraceMs: 15_000,
    lockout: { maxFailedAttempts: 5, lockDurationMs: 15 * MINUTE },
    rateLimitsEnabled: true,
  };
}

export const appConfig: AppConfig = buildAppConfig(env);
