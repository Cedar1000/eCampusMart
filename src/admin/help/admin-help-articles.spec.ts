import { slugOf } from './admin-help-articles.service';
import { lagosDay } from 'src/help/help.service';

describe('Help Centre', () => {
  it('makes an address from a title', () => {
    expect(slugOf('My withdrawal is pending')).toBe('my-withdrawal-is-pending');
    expect(slugOf('  NIN & identity: why?  ')).toBe('nin-identity-why');
    expect(slugOf('!!!')).toBe('article');
    expect(slugOf('a'.repeat(200))).toHaveLength(120);
  });

  it('counts views by the Lagos day', () => {
    // 23:30 UTC is already the next day in Lagos
    expect(lagosDay(new Date('2026-12-24T23:30:00Z'))).toBe('2026-12-25');
    expect(lagosDay(new Date('2026-12-24T22:30:00Z'))).toBe('2026-12-24');
  });
});
