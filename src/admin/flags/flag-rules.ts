// The automatic checks (admin issue #23). Tune them here

export const FLAG_RULES = [
  'new_account_high_value_listing',
  'many_reports',
  'repeated_cancellations',
] as const;
export type FlagRule = (typeof FLAG_RULES)[number];
export const FLAG_STATUSES = ['open', 'dismissed', 'actioned'] as const;
export type FlagStatus = (typeof FLAG_STATUSES)[number];
export type FlagSubjectType = 'user' | 'store' | 'listing';

// A product listed at this price or more (in naira, as product prices are),
// by an account younger than NEW_ACCOUNT_DAYS when it listed it. Products
// only: rents and services are often high for good reasons
export const HIGH_VALUE_NAIRA = 200_000;
export const NEW_ACCOUNT_DAYS = 7;

// This many different people reporting a person (or their stores, listings,
// messages or reviews) within the window
export const MANY_REPORTS_REPORTERS = 3;
export const REPORTS_WINDOW_DAYS = 30;

// A seller cancelling this many orders within the window
export const REPEATED_CANCELLATIONS = 3;
export const CANCELLATIONS_WINDOW_DAYS = 30;

// "₦450,000"
export const naira = (value: number) =>
  `₦${Math.round(value).toLocaleString('en-NG')}`;

export const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;
