export const AI_TONES = [
  'friendly',
  'professional',
  'energetic',
  'elegant',
  'playful',
  'informative',
] as const;
export type AiTone = (typeof AI_TONES)[number];

export const AI_MARKETING_KINDS = [
  'social_caption',
  'promo_message',
  'email_draft',
  'announcement',
  'headline',
  'audience_copy',
  'campaign_ideas',
] as const;
export type AiMarketingKind = (typeof AI_MARKETING_KINDS)[number];

export const AI_MARKETING_KIND_LABELS: Record<AiMarketingKind, string> = {
  social_caption: 'Social media caption',
  promo_message: 'Promotional message',
  email_draft: 'Email campaign draft',
  announcement: 'Event announcement',
  headline: 'Promotional headlines',
  audience_copy: 'Audience-specific copy',
  campaign_ideas: 'Campaign ideas',
};
