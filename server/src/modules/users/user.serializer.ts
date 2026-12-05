import type { AuthUser } from '@eventra/shared';
import type { Types } from 'mongoose';

import type { User } from './user.model.js';

type SerializableUser = User & {
  _id: Types.ObjectId;
  createdAt: Date;
  passwordHash?: string | null;
  googleId?: string | null;
};

/**
 * The only shape in which a user leaves the API. Explicit allow-list: new
 * model fields are never exposed by accident.
 */
export function toAuthUser(
  user: SerializableUser,
  options: { hasPassword: boolean; googleLinked: boolean },
): AuthUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    emailVerified: Boolean(user.emailVerifiedAt),
    status: user.status,
    platformRole: user.platformRole,
    hasPassword: options.hasPassword,
    googleLinked: options.googleLinked,
    createdAt: user.createdAt.toISOString(),
  };
}
