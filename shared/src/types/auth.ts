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
  /** Image URL built by the API from a stored reference; null when unset. */
  avatarUrl: string | null;
  phone: string | null;
  city: string | null;
  countryCode: string | null;
  bio: string | null;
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

/** Fields a user may change on their own profile. Everything else is protected. */
export interface ProfileUpdate {
  name?: string;
  phone?: string | null;
  city?: string | null;
  countryCode?: string | null;
  bio?: string | null;
}

/** Signed parameters for a direct browser upload to Cloudinary. */
export interface AvatarUploadSignature {
  uploadUrl: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  allowedFormats: string;
  maxBytes: number;
}
