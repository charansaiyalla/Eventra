import { cityKey, type RecommendedEvent } from '@eventra/shared';
import { Types } from 'mongoose';

import { BookingModel } from '../bookings/booking.model.js';
import { WishlistItemModel } from '../customers/wishlist.model.js';
import { CategoryModel } from '../catalog/category.model.js';
import { EventModel } from '../events/event.model.js';
import type { PublicEventsService } from '../marketplace/public-events.service.js';
import { UserModel } from '../users/user.model.js';

const DAY = 86_400_000;
const POOL = 200;

/**
 * Personalised event recommendations. Deliberately does NOT need an AI
 * provider and never sends browsing data anywhere: it scores public,
 * on-sale, upcoming events against the customer's OWN signals (categories of
 * events they saved or booked, their profile city) and explains each pick.
 * Candidates come from the same public filter as the marketplace, so drafts,
 * cancelled, archived, ended, suspended, sold-out and suspended-organizer
 * events can never appear.
 */
export class RecommendationsService {
  constructor(private readonly publicEvents: PublicEventsService) {}

  async forUser(userId: string | null, limit = 8, now = new Date()): Promise<RecommendedEvent[]> {
    const base = await this.publicEvents.baseFilter(now);
    const candidates = await EventModel.find({
      ...base,
      'pricing.available': true,
      startsAt: { $lte: new Date(now.getTime() + 120 * DAY) },
    })
      .select('_id categoryIds location.cityKey startsAt stats.popularity')
      .sort({ startsAt: 1 })
      .limit(POOL)
      .lean();
    if (candidates.length === 0) return [];

    const interest = new Map<string, number>();
    let homeCity: string | null = null;
    const exclude = new Set<string>();
    if (userId) {
      const uid = new Types.ObjectId(userId);
      const [saved, booked, user] = await Promise.all([
        WishlistItemModel.find({ userId: uid }).select('eventId').limit(100).lean(),
        BookingModel.find({ userId: uid, confirmedAt: { $ne: null } })
          .select('eventId')
          .limit(100)
          .lean(),
        UserModel.findById(uid).select('city').lean(),
      ]);
      homeCity = user?.city ? cityKey(user.city) : null;
      for (const b of booked) exclude.add(b.eventId.toString());
      for (const s of saved) exclude.add(s.eventId.toString());
      const signalEvents = await EventModel.find({
        _id: { $in: [...saved, ...booked].map((x) => x.eventId) },
      })
        .select('categoryIds')
        .lean();
      for (const e of signalEvents)
        for (const c of e.categoryIds ?? [])
          interest.set(c.toString(), (interest.get(c.toString()) ?? 0) + 1);
    }

    const categoryNames = new Map(
      (
        await CategoryModel.find({ _id: { $in: [...interest.keys()] } })
          .select('name')
          .lean()
      ).map((c) => [c._id.toString(), c.name]),
    );
    const maxPopularity = Math.max(1, ...candidates.map((c) => c.stats?.popularity ?? 0));
    const scored = candidates
      .filter((c) => !exclude.has(c._id.toString()))
      .map((c) => {
        const reasons: string[] = [];
        let score = 0;
        const matched = (c.categoryIds ?? []).map(String).filter((id) => interest.has(id));
        if (matched.length) {
          score += 3 + Math.min(3, interest.get(matched[0]!) ?? 0);
          const name = categoryNames.get(matched[0]!);
          if (name) reasons.push(`Because you like ${name}`);
        }
        if (homeCity && c.location?.cityKey === homeCity) {
          score += 2;
          reasons.push('Near you');
        }
        const days = ((c.startsAt?.getTime() ?? now.getTime()) - now.getTime()) / DAY;
        if (days <= 7) {
          score += 1;
          reasons.push('Happening this week');
        }
        const popularity = (c.stats?.popularity ?? 0) / maxPopularity;
        if (popularity > 0.5) reasons.push('Popular right now');
        score += popularity;
        if (reasons.length === 0) reasons.push('Upcoming on Eventra');
        return { id: c._id, score, reasons };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    const summaries = await this.publicEvents.findIds(scored.map((s) => s.id));
    const reasonsBy = new Map(scored.map((s) => [s.id.toString(), s.reasons]));
    return summaries.map((e) => ({
      id: e.id,
      slug: e.slug,
      title: e.title,
      startsAt: e.startsAt,
      timezone: e.timezone,
      city: e.city,
      categoryName: e.category?.name ?? null,
      coverImageUrl: e.coverImageUrl,
      priceFrom: e.priceFrom,
      currency: e.currency,
      reasons: reasonsBy.get(e.id) ?? [],
    }));
  }
}
