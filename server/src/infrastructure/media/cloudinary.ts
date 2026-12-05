import { createHash, randomBytes } from 'node:crypto';

import type { AvatarUploadSignature } from '@eventra/shared';

import type { AppConfig } from '../../config/app.config.js';
import { AppError } from '../../utils/app-error.js';

export interface ImageReference {
  provider: 'cloudinary';
  publicId: string;
  version?: number | null;
}

const ALLOWED_FORMATS = 'jpg,jpeg,png,webp';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Folder for a kind of image owned by one entity, e.g. eventra/avatars/<userId>. */
export function mediaFolder(
  kind: 'avatars' | 'organizations' | 'categories' | 'events' | 'venues',
  ownerId: string,
): string {
  return `eventra/${kind}/${ownerId}`;
}

/** Builds the delivery URL for a stored reference. Never echoes a user-supplied URL. */
export function buildImageUrl(
  cloudName: string | undefined,
  image: ImageReference | null | undefined,
  transform = 'c_fill,g_face,w_256,h_256,f_auto,q_auto',
): string | null {
  if (!cloudName || !image) return null;
  const version = image.version ? `v${image.version}/` : '';
  return `https://res.cloudinary.com/${encodeURIComponent(cloudName)}/image/upload/${transform}/${version}${image.publicId}`;
}

/**
 * Cloudinary signed uploads. The browser uploads straight to Cloudinary with a
 * short-lived signature that pins the folder and public ID, so a user can only
 * ever create images inside their own folder. The API then stores the
 * resulting public ID (validated against that folder), not a URL.
 */
export class MediaService {
  constructor(private readonly config: AppConfig['media']) {}

  get enabled(): boolean {
    return Boolean(this.config.cloudinary);
  }

  get cloudName(): string | undefined {
    return this.config.cloudinary?.cloudName;
  }

  private requireConfig() {
    if (!this.config.cloudinary) {
      throw new AppError({
        statusCode: 503,
        code: 'MEDIA_UPLOADS_DISABLED',
        message: 'Image uploads are not available right now',
        isOperational: true,
      });
    }
    return this.config.cloudinary;
  }

  /** Cloudinary signature: SHA-1 of the sorted parameters followed by the API secret. */
  private sign(params: Record<string, string | number>, apiSecret: string): string {
    const payload = Object.keys(params)
      .sort()
      .map((key) => `${key}=${params[key]}`)
      .join('&');
    return createHash('sha1')
      .update(payload + apiSecret)
      .digest('hex');
  }

  createUploadSignature(folder: string): AvatarUploadSignature {
    const { cloudName, apiKey, apiSecret } = this.requireConfig();
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = randomBytes(12).toString('hex');
    const params = { allowed_formats: ALLOWED_FORMATS, folder, public_id: publicId, timestamp };
    return {
      uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
      apiKey,
      timestamp,
      signature: this.sign(params, apiSecret),
      folder,
      publicId,
      allowedFormats: ALLOWED_FORMATS,
      maxBytes: MAX_IMAGE_BYTES,
    };
  }

  /**
   * Accepts a public ID only if it lies in the expected folder and has the
   * shape our signatures produce (rejects path tricks and foreign images).
   */
  assertOwnedImage(folder: string, publicId: string): void {
    this.requireConfig();
    const pattern = new RegExp(`^${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[a-f0-9]{24}$`);
    if (!pattern.test(publicId)) {
      throw new AppError({
        statusCode: 400,
        code: 'INVALID_IMAGE',
        message: 'This image cannot be used',
      });
    }
  }
}
