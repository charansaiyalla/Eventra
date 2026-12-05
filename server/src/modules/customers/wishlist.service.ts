import type { PaginatedResult, WishlistEventState, WishlistItem } from '@eventra/shared';
import { Types } from 'mongoose';

import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import { EventModel } from '../events/event.model.js';
import type { PublicEventsService } from '../marketplace/public-events.service.js';

import { WishlistItemModel } from './wishlist.model.js';

export const MAX_WISHLIST_ITEMS = 500;
const eventNotFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');

/**
 * A user's saved events. Every query is keyed by the authenticated user's id,
 * so one user can never read or change another's list. Adds are idempotent
 * (unique index); the event's popularity counter moves only when a row is
 * actually inserted or deleted, so retries and double clicks can't skew it.
 */
export class WishlistService {
  constructor(private readonly publicEvents: PublicEventsService) {}

  private async bump(eventId: Types.ObjectId, delta: 1 | -1): Promise<void> {
    await EventModel.updateOne(
      delta < 0 ? { _id: eventId, 'stats.wishlistCount': { $gt: 0 } } : { _id: eventId },
      { $inc: { 'stats.wishlistCount': delta, 'stats.popularity': delta } },
    );
  }

  async add(userId: string, eventId: string): Promise<{ saved: true; created: boolean }> {
    const id = toObjectId(eventId, eventNotFound);
    // Only events people can actually see may be saved.
    const event = await EventModel.findOne({ _id: id, status: 'published' }).select('_id').lean();
    if (!event) throw eventNotFound();
    if ((await WishlistItemModel.countDocuments({ userId })) >= MAX_WISHLIST_ITEMS) {
      throw AppError.conflict(`You can save up to ${MAX_WISHLIST_ITEMS} events`, 'WISHLIST_FULL');
    }
    try {
      const result = await WishlistItemModel.updateOne(
        { userId, eventId: id },
        { $setOnInsert: { userId, eventId: id } },
        { upsert: true },
      );
      const created = result.upsertedCount === 1;
      if (created) await this.bump(id, 1);
      return { saved: true, created };
    } catch (err) {
      // Two concurrent upserts: the loser hits the unique index; the item exists.
      if (isDuplicateKey(err, 'user_event_unique')) return { saved: true, created: false };
      throw err;
    }
  }

  async remove(userId: string, eventId: string): Promise<{ saved: false; removed: boolean }> {
    const id = toObjectId(eventId, eventNotFound);
    const result = await WishlistItemModel.deleteOne({ userId, eventId: id });
    if (result.deletedCount === 1) await this.bump(id, -1);
    return { saved: false, removed: result.deletedCount === 1 };
  }

  /** Which of these events the user saved (for heart buttons on lists). */
  async status(userId: string, eventIds: readonly string[]): Promise<string[]> {
    const ids = eventIds
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (ids.length === 0) return [];
    const rows = await WishlistItemModel.find({ userId, eventId: { $in: ids } })
      .select('eventId')
      .lean();
    return rows.map((row) => row.eventId.toString());
  }

  async count(userId: string): Promise<number> {
    return WishlistItemModel.countDocuments({ userId });
  }

  /**
   * Saved events, newest first. Events that were cancelled, archived, ended,
   * unpublished or hidden stay in the list with their state, so the user
   * understands what happened (cards are only returned for listed events).
   */
  async list(
    userId: string,
    page: number,
    limit: number,
    now = new Date(),
  ): Promise<PaginatedResult<WishlistItem>> {
    const filter = { userId: new Types.ObjectId(userId) };
    const [rows, total] = await Promise.all([
      WishlistItemModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      WishlistItemModel.countDocuments(filter),
    ]);
    const items = await this.describe(rows, now);
    return { items, pagination: paginationMeta(page, limit, total) };
  }

  /** Upcoming saved events only (dashboard preview). */
  async upcoming(userId: string, limit: number, now = new Date()): Promise<WishlistItem[]> {
    const rows = await WishlistItemModel.find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(MAX_WISHLIST_ITEMS)
      .lean();
    const described = await this.describe(rows, now);
    return described
      .filter((item) => item.state === 'upcoming' && item.event)
      .sort((a, b) => a.event!.startsAt.localeCompare(b.event!.startsAt))
      .slice(0, limit);
  }

  private async describe(
    rows: { eventId: Types.ObjectId; createdAt: Date }[],
    now: Date,
  ): Promise<WishlistItem[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.eventId);
    const [events, listed] = await Promise.all([
      EventModel.find({ _id: { $in: ids } })
        .select('title slug status endsAt visibility')
        .lean(),
      this.publicEvents.findIds(ids),
    ]);
    const eventById = new Map(events.map((e) => [e._id.toString(), e]));
    const cardById = new Map(listed.map((card) => [card.id, card]));
    return rows.map((row) => {
      const id = row.eventId.toString();
      const event = eventById.get(id);
      const card = cardById.get(id) ?? null;
      let state: WishlistEventState = 'unavailable';
      if (event?.status === 'cancelled') state = 'cancelled';
      else if (event?.status === 'published' && event.endsAt && event.endsAt <= now)
        state = 'ended';
      else if (card) state = 'upcoming';
      return {
        eventId: id,
        addedAt: row.createdAt.toISOString(),
        state,
        title: event?.title ?? 'Removed event',
        slug: event?.slug ?? '',
        event: state === 'upcoming' ? card : null,
      };
    });
  }
}
