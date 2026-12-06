import type { AuthSessionResponse } from '@eventra/shared';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';

import type { AppConfig } from '../../../src/config/app.config.js';
import { DirectEmailDispatcher } from '../../../src/infrastructure/email/dispatchers.js';
import { MemoryTransport } from '../../../src/infrastructure/email/transports.js';
import { AppLifecycle } from '../../../src/infrastructure/lifecycle/app-lifecycle.js';
import { logger } from '../../../src/infrastructure/logging/logger.js';
import type {
  GoogleIdentity,
  GoogleTokenVerifier,
} from '../../../src/modules/auth/google-verifier.js';
import { UserModel } from '../../../src/modules/users/user.model.js';
import { createApp } from '../../../src/app.js';
import { createServices, type ServiceOverrides, type Services } from '../../../src/services.js';
import { AppError } from '../../../src/utils/app-error.js';
import { TEST_CLIENT_URL, buildTestConfig, type ConfigOverrides } from '../../helpers/test-app.js';

/** Test double for Google: maps fake credentials to identities, rejects anything else. */
export class FakeGoogleVerifier implements GoogleTokenVerifier {
  readonly enabled = true;
  private readonly identities = new Map<string, GoogleIdentity>();

  /** Registers an identity and returns the fake credential that resolves to it. */
  issue(identity: GoogleIdentity): string {
    const credential = `fake-google-id-token.${identity.subject}.${'x'.repeat(100)}`;
    this.identities.set(credential, identity);
    return credential;
  }

  verify(idToken: string): Promise<GoogleIdentity> {
    const identity = this.identities.get(idToken);
    if (!identity) {
      return Promise.reject(
        new AppError({
          statusCode: 401,
          code: 'INVALID_GOOGLE_TOKEN',
          message: 'Google sign-in could not be verified',
        }),
      );
    }
    return Promise.resolve(identity);
  }
}

export interface AuthHarness {
  app: Express;
  config: AppConfig;
  services: Services;
  mail: MemoryTransport;
  google: FakeGoogleVerifier;
}

export function createAuthHarness(
  overrides: ConfigOverrides = {},
  serviceOverrides: Pick<ServiceOverrides, 'media' | 'paymentGateway' | 'aiProvider'> = {},
): AuthHarness {
  const config = buildTestConfig(
    {},
    { ...overrides, auth: { rateLimitsEnabled: false, ...overrides.auth } },
  );
  const mail = new MemoryTransport();
  const google = new FakeGoogleVerifier();
  const services = createServices(config, {
    emailDispatcher: new DirectEmailDispatcher(mail, logger),
    googleVerifier: google,
    ...serviceOverrides,
  });
  const app = createApp({ config, lifecycle: new AppLifecycle(), services });
  return { app, config, services, mail, google };
}

/** Headers a browser on the Eventra client sends with cookie-authenticated requests. */
export const BROWSER_HEADERS = { Origin: TEST_CLIENT_URL, 'X-Requested-With': 'XMLHttpRequest' };

export const DEFAULT_PASSWORD = 'correct-Horse-battery-9';

/** Extracts the token from the `#token=` fragment of the last emailed link. */
export function tokenFromEmail(mail: MemoryTransport, to: string, category: string): string {
  const message = mail.lastTo(to, category);
  expect(message, `expected a ${category} email to ${to}`).toBeDefined();
  const match = /#token=([A-Za-z0-9_-]{43})/.exec(message!.text);
  expect(match, 'expected a token link in the email').not.toBeNull();
  return match![1]!;
}

/** Returns the Set-Cookie value of the refresh cookie, e.g. "eventra_rt=abc". */
export function refreshCookieFrom(res: Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith('eventra_rt='))?.split(';')[0];
}

export async function registerUser(
  harness: AuthHarness,
  user: { name?: string; email: string; password?: string },
): Promise<void> {
  const password = user.password ?? DEFAULT_PASSWORD;
  await request(harness.app)
    .post('/api/v1/auth/register')
    .send({
      name: user.name ?? 'Test User',
      email: user.email,
      password,
      confirmPassword: password,
      acceptTerms: true,
    })
    .expect(202);
}

export async function registerVerifiedUser(
  harness: AuthHarness,
  user: { name?: string; email: string; password?: string },
): Promise<void> {
  await registerUser(harness, user);
  const token = tokenFromEmail(harness.mail, user.email.toLowerCase(), 'email_verification');
  await request(harness.app).post('/api/v1/auth/verify-email').send({ token }).expect(200);
}

export interface SignedIn {
  accessToken: string;
  /** "eventra_rt=..." for the Cookie header. */
  cookie: string;
  user: AuthSessionResponse['user'];
}

export async function login(
  harness: AuthHarness,
  email: string,
  password = DEFAULT_PASSWORD,
): Promise<SignedIn> {
  const res = await request(harness.app)
    .post('/api/v1/auth/login')
    .send({ email, password })
    .expect(200);
  const body = res.body as { data: AuthSessionResponse };
  return {
    accessToken: body.data.accessToken,
    cookie: refreshCookieFrom(res)!,
    user: body.data.user,
  };
}

/** Registers, verifies and signs in a user in one step. */
export async function signUpAndLogin(
  harness: AuthHarness,
  email: string,
  options: { name?: string; platformRole?: 'user' | 'super_admin' } = {},
): Promise<SignedIn> {
  await registerVerifiedUser(harness, { email, name: options.name });
  if (options.platformRole)
    await UserModel.updateOne({ email }, { $set: { platformRole: options.platformRole } });
  return login(harness, email);
}

export const bearer = (session: SignedIn) => ({ Authorization: `Bearer ${session.accessToken}` });
