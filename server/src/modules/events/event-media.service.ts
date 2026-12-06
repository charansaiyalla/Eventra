import type { AvatarUploadSignature, OrganizerEvent } from '@eventra/shared';
import { Types } from 'mongoose';

import {
  mediaFolder,
  MAX_IMAGE_BYTES,
  type MediaService,
} from '../../infrastructure/media/cloudinary.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import type { MediaCleanupService } from '../media/media-cleanup.service.js';

import { EventModel } from './event.model.js';
import type { EventsService, LeanEvent } from './events.service.js';

export const MAX_GALLERY_IMAGES = 10;
const ALLOWED_FORMATS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const LIMITS = {
  cover: { minWidth: 1000, minHeight: 500 },
  gallery: { minWidth: 600, minHeight: 400 },
  maxDimension: 10_000,
} as const;

export type ImageKind = 'cover' | 'gallery';

export interface AttachImageInput {
  publicId: string;
  alt?: string | null | undefined;
}

/**
 * Event cover and gallery images. Uploads go browser -> Cloudinary with a
 * signature pinned to this event's folder; attaching re-reads the asset from
 * Cloudinary and enforces format / size / dimension limits server-side.
 * Replaced or removed images are queued for deletion and only deleted once
 * nothing references them.
 */
export class EventMediaService {
  constructor(
    private readonly events: EventsService,
    private readonly media: MediaService,
    private readonly cleanup: MediaCleanupService,
    private readonly audit: AuditService,
  ) {}

  private folder(eventId: string): string {
    return mediaFolder('events', eventId);
  }

  private async loadEditable(org: OrganizationContext, eventId: string): Promise<LeanEvent> {
    const event = await this.events.load(org, eventId);
    if (event.status !== 'draft' && event.status !== 'published') {
      throw AppError.conflict(`A ${event.status} event can't be edited`, 'EVENT_READ_ONLY');
    }
    return event;
  }

  async uploadSignature(
    org: OrganizationContext,
    eventId: string,
    kind: ImageKind,
  ): Promise<AvatarUploadSignature> {
    const event = await this.loadEditable(org, eventId);
    if (kind === 'gallery' && event.gallery.length >= MAX_GALLERY_IMAGES) {
      throw AppError.conflict(
        `A gallery holds at most ${MAX_GALLERY_IMAGES} images`,
        'GALLERY_FULL',
      );
    }
    return this.media.createUploadSignature(this.folder(eventId));
  }

  /** Verifies the uploaded asset with Cloudinary and returns the stored image subdocument. */
  private async verify(eventId: string, kind: ImageKind, input: AttachImageInput) {
    this.media.assertOwnedImage(this.folder(eventId), input.publicId);
    const details = await this.media.inspectImage(input.publicId);
    if (!details) {
      throw AppError.badRequest(
        'The uploaded image was not found. Upload it again.',
        'IMAGE_NOT_FOUND',
      );
    }
    const problems: string[] = [];
    if (!ALLOWED_FORMATS.has(details.format.toLowerCase()))
      problems.push('Use a JPG, PNG or WebP image');
    if (details.bytes > MAX_IMAGE_BYTES) problems.push('Images must be 5 MB or smaller');
    const min = LIMITS[kind];
    if (details.width < min.minWidth || details.height < min.minHeight) {
      problems.push(`Images must be at least ${min.minWidth}×${min.minHeight} pixels`);
    }
    if (details.width > LIMITS.maxDimension || details.height > LIMITS.maxDimension) {
      problems.push('Image dimensions are too large');
    }
    if (problems.length > 0) {
      // The rejected upload is useless: queue it for deletion.
      await this.cleanup.schedule([input.publicId], 'rejected_upload');
      throw new AppError({
        statusCode: 400,
        code: 'INVALID_IMAGE',
        message: problems[0]!,
        details: problems,
      });
    }
    return {
      _id: new Types.ObjectId(),
      provider: 'cloudinary' as const,
      publicId: details.publicId,
      version: details.version,
      width: details.width,
      height: details.height,
      format: details.format,
      bytes: details.bytes,
      alt: input.alt ?? null,
    };
  }

  /** Conditional write: still editable, same revision; bumps the revision. */
  private async write(
    event: LeanEvent,
    update: Record<string, unknown>,
    extraFilter: Record<string, unknown> = {},
  ): Promise<LeanEvent> {
    const updated = await EventModel.findOneAndUpdate(
      {
        _id: event._id,
        organizationId: event.organizationId,
        status: { $in: ['draft', 'published'] },
        revision: event.revision,
        ...extraFilter,
      },
      { ...update, $inc: { revision: 1 } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) {
      throw AppError.conflict(
        'This event was changed meanwhile. Reload and try again.',
        'EVENT_CHANGED',
      );
    }
    return updated as LeanEvent;
  }

  private async record(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    action: string,
    context: RequestContext,
  ) {
    await this.audit.record({
      action: `event.media.${action}`,
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      context,
    });
  }

  async setCover(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    input: AttachImageInput,
    context: RequestContext,
  ): Promise<OrganizerEvent> {
    const event = await this.loadEditable(org, eventId);
    const image = await this.verify(eventId, 'cover', input);
    const previous = event.coverImage?.publicId;
    const updated = await this.write(event, {
      $set: { coverImage: image, updatedBy: new Types.ObjectId(userId) },
    });
    if (previous && previous !== image.publicId)
      await this.cleanup.schedule([previous], 'cover_replaced');
    await this.record(org, userId, eventId, 'cover_set', context);
    return this.events.serialize(updated);
  }

  async removeCover(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    context: RequestContext,
  ) {
    const event = await this.loadEditable(org, eventId);
    if (!event.coverImage) return this.events.serialize(event);
    const updated = await this.write(event, {
      $set: { coverImage: null, updatedBy: new Types.ObjectId(userId) },
    });
    await this.cleanup.schedule([event.coverImage.publicId], 'cover_removed');
    await this.record(org, userId, eventId, 'cover_removed', context);
    return this.events.serialize(updated);
  }

  async addToGallery(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    input: AttachImageInput,
    context: RequestContext,
  ): Promise<OrganizerEvent> {
    const event = await this.loadEditable(org, eventId);
    if (event.gallery.length >= MAX_GALLERY_IMAGES) {
      throw AppError.conflict(
        `A gallery holds at most ${MAX_GALLERY_IMAGES} images`,
        'GALLERY_FULL',
      );
    }
    if (event.gallery.some((image) => image.publicId === input.publicId)) {
      return this.events.serialize(event); // Idempotent retry.
    }
    const image = await this.verify(eventId, 'gallery', input);
    // The array-size guard makes the limit hold even under concurrent uploads.
    const updated = await this.write(
      event,
      { $push: { gallery: image }, $set: { updatedBy: new Types.ObjectId(userId) } },
      { [`gallery.${MAX_GALLERY_IMAGES - 1}`]: { $exists: false } },
    );
    await this.record(org, userId, eventId, 'gallery_added', context);
    return this.events.serialize(updated);
  }

  async removeFromGallery(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    imageId: string,
    context: RequestContext,
  ): Promise<OrganizerEvent> {
    const event = await this.loadEditable(org, eventId);
    const image = event.gallery.find((item) => item._id.toString() === imageId);
    if (!image) throw AppError.notFound('Image not found', 'IMAGE_NOT_FOUND');
    const updated = await this.write(event, {
      $pull: { gallery: { _id: image._id } },
      $set: { updatedBy: new Types.ObjectId(userId) },
    });
    await this.cleanup.schedule([image.publicId], 'gallery_removed');
    await this.record(org, userId, eventId, 'gallery_removed', context);
    return this.events.serialize(updated);
  }

  /** `ids` must be exactly the current gallery image ids, in the new order. */
  async reorderGallery(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    ids: readonly string[],
    context: RequestContext,
  ): Promise<OrganizerEvent> {
    const event = await this.loadEditable(org, eventId);
    const byId = new Map(event.gallery.map((image) => [image._id.toString(), image]));
    if (
      ids.length !== byId.size ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => byId.has(id))
    ) {
      throw AppError.badRequest('Send every gallery image id exactly once', 'INVALID_ORDER');
    }
    const updated = await this.write(event, {
      $set: { gallery: ids.map((id) => byId.get(id)!), updatedBy: new Types.ObjectId(userId) },
    });
    await this.record(org, userId, eventId, 'gallery_reordered', context);
    return this.events.serialize(updated);
  }

  async updateAlt(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    imageId: string,
    alt: string | null,
  ): Promise<OrganizerEvent> {
    const event = await this.loadEditable(org, eventId);
    if (event.coverImage?._id.toString() === imageId) {
      return this.events.serialize(
        await this.write(event, {
          $set: { 'coverImage.alt': alt, updatedBy: new Types.ObjectId(userId) },
        }),
      );
    }
    const index = event.gallery.findIndex((image) => image._id.toString() === imageId);
    if (index < 0) throw AppError.notFound('Image not found', 'IMAGE_NOT_FOUND');
    return this.events.serialize(
      await this.write(event, {
        $set: { [`gallery.${index}.alt`]: alt, updatedBy: new Types.ObjectId(userId) },
      }),
    );
  }
}
