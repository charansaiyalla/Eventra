export type UserStatus = 'active' | 'suspended' | 'deactivated';
export type PlatformRole = 'user' | 'super_admin';

/** The signed-in user as returned by the API. Never includes credentials. */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  status: UserStatus;
  platformRole: PlatformRole;
  hasPassword: boolean;
  googleLinked: boolean;
  createdAt: string;
}

/** Response of login, Google login and refresh. The refresh token is only ever a cookie. */
export interface AuthSessionResponse {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  user: AuthUser;
}

export interface SessionSummary {
  id: string;
  current: boolean;
  authMethod: 'password' | 'google';
  device: { browser: string; os: string; type: 'desktop' | 'mobile' | 'tablet' | 'unknown' };
  ipAddress: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
}
