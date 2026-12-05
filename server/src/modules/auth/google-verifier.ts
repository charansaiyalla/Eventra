import { OAuth2Client } from 'google-auth-library';

import { AppError } from '../../utils/app-error.js';

export interface GoogleIdentity {
  /** Stable Google account ID ("sub"). */
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

export interface GoogleTokenVerifier {
  readonly enabled: boolean;
  /** Throws 401 INVALID_GOOGLE_TOKEN when the token is not valid for this app. */
  verify(idToken: string): Promise<GoogleIdentity>;
}

const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

/**
 * Verifies Google ID tokens with Google's official library: signature against
 * Google's rotating public keys, audience (= our client ID), issuer and expiry.
 * Identity data from the browser is never trusted without this check.
 */
export class GoogleAuthLibraryVerifier implements GoogleTokenVerifier {
  private readonly client: OAuth2Client | null;

  constructor(private readonly clientId: string | undefined) {
    this.client = clientId ? new OAuth2Client({ clientId }) : null;
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    if (!this.client || !this.clientId) {
      throw new AppError({
        statusCode: 503,
        code: 'GOOGLE_LOGIN_DISABLED',
        message: 'Google sign-in is not available',
        isOperational: true,
      });
    }

    let payload;
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: this.clientId });
      payload = ticket.getPayload();
    } catch (err) {
      throw new AppError({
        statusCode: 401,
        code: 'INVALID_GOOGLE_TOKEN',
        message: 'Google sign-in could not be verified',
        cause: err,
      });
    }

    if (!payload?.sub || !payload.email || !payload.iss || !GOOGLE_ISSUERS.has(payload.iss)) {
      throw new AppError({
        statusCode: 401,
        code: 'INVALID_GOOGLE_TOKEN',
        message: 'Google sign-in could not be verified',
      });
    }

    return {
      subject: payload.sub,
      email: payload.email,
      emailVerified: payload.email_verified === true,
      name: payload.name ?? null,
    };
  }
}
