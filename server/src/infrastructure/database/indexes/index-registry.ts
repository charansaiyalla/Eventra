import { AuditLogModel } from '../../../modules/audit/audit-log.model.js';
import { SessionModel } from '../../../modules/auth/session.model.js';
import { CategoryModel } from '../../../modules/catalog/category.model.js';
import { BookingModel } from '../../../modules/bookings/booking.model.js';
import {
  CouponCustomerUseModel,
  CouponModel,
  CouponRedemptionModel,
} from '../../../modules/coupons/coupon.model.js';
import { AiInsightModel } from '../../../modules/ai/ai-features.service.js';
import { AiUsageModel } from '../../../modules/ai/ai-usage.model.js';
import { EventReportModel } from '../../../modules/admin/event-moderation.js';
import { PlanModel, SubscriptionModel } from '../../../modules/admin/plans.js';
import { PlatformSettingsModel } from '../../../modules/admin/platform-settings.js';
import {
  EventDailyStatModel,
  EventVisitorDayModel,
} from '../../../modules/analytics/analytics.model.js';
import {
  CampaignModel,
  CampaignRecipientModel,
  MarketingUnsubscribeModel,
} from '../../../modules/marketing/marketing.model.js';
import {
  NotificationModel,
  NotificationPreferenceModel,
} from '../../../modules/notifications/notification.model.js';
import { ReviewModel, ReviewReportModel } from '../../../modules/reviews/review.model.js';
import { CheckinLogModel } from '../../../modules/checkin/checkin-log.model.js';
import { IssuedTicketModel } from '../../../modules/digital-tickets/issued-ticket.model.js';
import { OutboxMessageModel } from '../../../modules/outbox/outbox.service.js';
import { PaymentModel, WebhookEventModel } from '../../../modules/payments/payment.model.js';
import { RefundModel } from '../../../modules/refunds/refund.model.js';
import { WishlistItemModel } from '../../../modules/customers/wishlist.model.js';
import { EventModel } from '../../../modules/events/event.model.js';
import { MediaDeletionModel } from '../../../modules/media/media-deletion.model.js';
import {
  CustomerQuotaModel,
  ReservationModel,
} from '../../../modules/reservations/reservation.model.js';
import { TicketTypeModel } from '../../../modules/tickets/ticket-type.model.js';
import { VenueModel } from '../../../modules/venues/venue.model.js';
import { VerificationTokenModel } from '../../../modules/auth/verification-token.model.js';
import { InvitationModel } from '../../../modules/organizations/invitation.model.js';
import { MembershipModel } from '../../../modules/organizations/membership.model.js';
import { OrganizationModel } from '../../../modules/organizations/organization.model.js';
import { RoleModel } from '../../../modules/organizations/role.model.js';
import { UserModel } from '../../../modules/users/user.model.js';

import type { IndexedModel } from './index-manager.js';

/** Every model whose indexes `pnpm db:indexes` manages. Add new models here. */
export const indexedModels: readonly IndexedModel[] = [
  UserModel,
  SessionModel,
  VerificationTokenModel,
  AuditLogModel,
  OrganizationModel,
  MembershipModel,
  RoleModel,
  InvitationModel,
  CategoryModel,
  EventModel,
  VenueModel,
  MediaDeletionModel,
  TicketTypeModel,
  WishlistItemModel,
  ReservationModel,
  CustomerQuotaModel,
  BookingModel,
  CouponModel,
  CouponRedemptionModel,
  CouponCustomerUseModel,
  PaymentModel,
  WebhookEventModel,
  OutboxMessageModel,
  RefundModel,
  IssuedTicketModel,
  CheckinLogModel,
  NotificationModel,
  NotificationPreferenceModel,
  ReviewModel,
  ReviewReportModel,
  EventVisitorDayModel,
  EventDailyStatModel,
  CampaignModel,
  CampaignRecipientModel,
  MarketingUnsubscribeModel,
  PlatformSettingsModel,
  PlanModel,
  SubscriptionModel,
  EventReportModel,
  AiUsageModel,
  AiInsightModel,
];
