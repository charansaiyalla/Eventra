import type { AvatarUploadSignature } from '@eventra/shared';
import axios from 'axios';

import { ApiError } from './api/api-error';

export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Uploads a file straight from the browser to Cloudinary using a signature
 * issued by the Eventra API (the file never passes through our servers).
 * Returns the reference the API then validates and stores.
 */
export async function uploadSignedImage(
  signature: AvatarUploadSignature,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ publicId: string; version: number }> {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    throw new ApiError({
      status: null,
      code: 'UNSUPPORTED_FILE',
      message: 'Choose a JPG, PNG or WebP image',
    });
  }
  if (file.size > signature.maxBytes) {
    throw new ApiError({
      status: null,
      code: 'FILE_TOO_LARGE',
      message: 'Choose an image under 5 MB',
    });
  }
  const form = new FormData();
  form.append('file', file);
  form.append('api_key', signature.apiKey);
  form.append('timestamp', String(signature.timestamp));
  form.append('signature', signature.signature);
  form.append('folder', signature.folder);
  form.append('public_id', signature.publicId);
  form.append('allowed_formats', signature.allowedFormats);
  try {
    const { data } = await axios.post<{ public_id: string; version: number }>(
      signature.uploadUrl,
      form,
      {
        timeout: 60_000,
        onUploadProgress: (event) => {
          if (onProgress && event.total) onProgress(Math.round((event.loaded / event.total) * 100));
        },
      },
    );
    return { publicId: data.public_id, version: data.version };
  } catch (error) {
    throw new ApiError({
      status: null,
      code: 'UPLOAD_FAILED',
      message: 'The image could not be uploaded. Try a JPG, PNG or WebP under 5 MB.',
      cause: error,
    });
  }
}
