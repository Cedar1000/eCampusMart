import type { Broadcast } from './broadcast.entity';
import { view } from './admin-broadcasts.service';

const row = (over: Partial<Broadcast>) =>
  ({
    id: 'b',
    title: 'Exams week',
    body: 'Meet in busy places.',
    audienceType: 'everyone',
    campusIds: [],
    status: 'scheduled',
    scheduledFor: null,
    sentAt: null,
    recipients: null,
    delivered: null,
    createdById: 's',
    createdByName: 'Ngozi',
    createdAt: new Date('2026-12-24T09:00:00Z'),
    ...over,
  }) as Broadcast;

describe('push broadcasts', () => {
  it('shows campus ids only for a campus audience', () => {
    expect(view(row({})).audience).toEqual({ type: 'everyone' });
    expect(
      view(row({ audienceType: 'campuses', campusIds: ['c1', 'c2'] })).audience,
    ).toEqual({ type: 'campuses', campusIds: ['c1', 'c2'] });
  });

  it('names who created it, never more about the staff member', () => {
    expect(view(row({})).createdBy).toEqual({ id: 's', name: 'Ngozi' });
  });
});
