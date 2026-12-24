// The contract's values (admin repo, contract/openapi.yaml: ReportTargetType,
// ReportCategory, ReportStatus)
export const REPORT_TARGET_TYPES = [
  'listing',
  'user',
  'message',
  'review',
] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_CATEGORIES = [
  'scam',
  'prohibited_item',
  'harassment',
  'spam',
  'fake_review',
  'impersonation',
  'inappropriate_content',
  'other',
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const REPORT_STATUSES = ['open', 'actioned', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

// What a moderator can decide (the contract's ReportAction), and which fit
// each kind of thing. Every report can be dismissed, or the person behind it
// warned, suspended or banned
export const REPORT_ACTIONS = [
  'dismiss',
  'warn_user',
  'suspend_user',
  'ban_user',
  'hide_listing',
  'remove_listing',
  'remove_review',
  'remove_message',
] as const;
export type ReportAction = (typeof REPORT_ACTIONS)[number];

const ON_PERSON: ReportAction[] = [
  'dismiss',
  'warn_user',
  'suspend_user',
  'ban_user',
];
export const ACTIONS_FOR: Record<
  'listing' | 'user' | 'message' | 'review',
  readonly ReportAction[]
> = {
  listing: [...ON_PERSON, 'hide_listing', 'remove_listing'],
  message: [...ON_PERSON, 'remove_message'],
  review: [...ON_PERSON, 'remove_review'],
  user: ON_PERSON,
};
export const REPORT_LISTING_KINDS = ['product', 'service', 'housing'] as const;
export type ReportListingKind = (typeof REPORT_LISTING_KINDS)[number];
export type ReportOwnerType = 'user' | 'product-store' | 'service-store';

// The reasons that fit each kind of thing. The app shows only these, and
// anything else is refused
export const CATEGORIES_FOR: Record<
  ReportTargetType,
  readonly ReportCategory[]
> = {
  listing: [
    'scam',
    'prohibited_item',
    'spam',
    'impersonation',
    'inappropriate_content',
    'other',
  ],
  user: [
    'scam',
    'harassment',
    'spam',
    'impersonation',
    'inappropriate_content',
    'other',
  ],
  message: ['scam', 'harassment', 'spam', 'inappropriate_content', 'other'],
  review: [
    'fake_review',
    'harassment',
    'spam',
    'inappropriate_content',
    'other',
  ],
};

const HOUR_MS = 60 * 60 * 1000;

// Harm to someone, or something that mustn't be sold, is due in a day; the
// rest in three
const URGENT: readonly ReportCategory[] = [
  'scam',
  'harassment',
  'prohibited_item',
  'impersonation',
];

export const dueAtFor = (category: ReportCategory, from = new Date()) =>
  new Date(from.getTime() + (URGENT.includes(category) ? 24 : 72) * HOUR_MS);

// Reports one user may make in 24 hours. A repeat of an open report doesn't
// count
export const DAILY_REPORT_LIMIT = 20;
