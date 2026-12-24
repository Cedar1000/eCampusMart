import {
  CATEGORIES_FOR,
  REPORT_CATEGORIES,
  REPORT_TARGET_TYPES,
  dueAtFor,
} from './report-rules';

describe('report rules', () => {
  it('offers each reason on at least one kind of thing', () => {
    const used = new Set(REPORT_TARGET_TYPES.flatMap((t) => CATEGORIES_FOR[t]));
    expect([...used].sort()).toEqual([...REPORT_CATEGORIES].sort());
  });

  it('keeps reasons to the things they fit', () => {
    expect(CATEGORIES_FOR.review).toContain('fake_review');
    for (const type of ['listing', 'user', 'message'] as const) {
      expect(CATEGORIES_FOR[type]).not.toContain('fake_review');
    }
    expect(CATEGORIES_FOR.listing).toContain('prohibited_item');
    expect(CATEGORIES_FOR.message).not.toContain('prohibited_item');
    expect(CATEGORIES_FOR.listing).not.toContain('harassment');
    for (const type of REPORT_TARGET_TYPES) {
      expect(CATEGORIES_FOR[type]).toContain('other');
    }
  });

  it('gives urgent reasons a day and the rest three', () => {
    const from = new Date('2026-12-24T10:00:00Z');
    const hours = (category: Parameters<typeof dueAtFor>[0]) =>
      (dueAtFor(category, from).getTime() - from.getTime()) / 3600000;
    for (const urgent of [
      'scam',
      'harassment',
      'prohibited_item',
      'impersonation',
    ] as const) {
      expect(hours(urgent)).toBe(24);
    }
    for (const rest of [
      'spam',
      'fake_review',
      'inappropriate_content',
      'other',
    ] as const) {
      expect(hours(rest)).toBe(72);
    }
  });
});
