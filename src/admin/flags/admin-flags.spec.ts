import type { Flag } from './flag.entity';
import { naira, plural } from './flag-rules';
import { view } from './admin-flags.service';

const flag = (over: Partial<Flag>) =>
  ({
    id: 'f',
    rule: 'many_reports',
    subjectType: 'user',
    subjectId: 'u',
    subjectKind: null,
    subjectUserId: 'u',
    label: 'Ada Okafor',
    details: 'x',
    status: 'open',
    createdAt: new Date('2026-12-24T09:00:00Z'),
    ...over,
  }) as Flag;

describe('automatic flags', () => {
  it('words amounts and counts', () => {
    expect(naira(450000)).toBe('₦450,000');
    expect(plural(1, 'day')).toBe('1 day');
    expect(plural(3, 'order')).toBe('3 orders');
  });

  it('gives the app the kind it needs to open the subject', () => {
    expect(
      view(flag({ subjectType: 'listing', subjectKind: 'product' })).subject,
    ).toMatchObject({ listingKind: 'product', storeKind: null });
    expect(
      view(flag({ subjectType: 'store', subjectKind: 'service' })).subject,
    ).toMatchObject({ storeKind: 'service', listingKind: null });
    expect(view(flag({})).subject).toMatchObject({
      storeKind: null,
      listingKind: null,
    });
  });
});
