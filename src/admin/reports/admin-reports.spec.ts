import { withoutRemoved } from 'src/chat/chat.service';
import type { Message } from 'src/chat/entities/message.entity';
import { ACTIONS_FOR } from 'src/report/report-rules';
import { REVIEWED_NOTICE, warningNotice } from './admin-reports.service';

describe('the reports queue', () => {
  it('offers the decisions the web app shows for each kind of thing', () => {
    expect([...ACTIONS_FOR.listing].sort()).toEqual(
      [
        'dismiss',
        'hide_listing',
        'remove_listing',
        'warn_user',
        'suspend_user',
        'ban_user',
      ].sort(),
    );
    expect([...ACTIONS_FOR.message].sort()).toEqual(
      [
        'dismiss',
        'remove_message',
        'warn_user',
        'suspend_user',
        'ban_user',
      ].sort(),
    );
    expect([...ACTIONS_FOR.review].sort()).toEqual(
      [
        'dismiss',
        'remove_review',
        'warn_user',
        'suspend_user',
        'ban_user',
      ].sort(),
    );
    expect([...ACTIONS_FOR.user].sort()).toEqual(
      ['dismiss', 'warn_user', 'suspend_user', 'ban_user'].sort(),
    );
  });

  it('never tells a reporter what was done', () => {
    expect(`${REVIEWED_NOTICE.title} ${REVIEWED_NOTICE.body}`).not.toMatch(
      /hid|remov|suspend|ban|warn|dismiss/i,
    );
  });

  it('warns about the right thing, in standard words', () => {
    expect(
      warningNotice({ targetType: 'listing', label: 'iPhone 12' }).body,
    ).toContain('your listing "iPhone 12"');
    expect(
      warningNotice({ targetType: 'message', label: 'Bola' }).body,
    ).toContain('a message you sent');
    expect(
      warningNotice({ targetType: 'review', label: 'Chidi' }).body,
    ).toContain('a review you wrote');
    expect(warningNotice({ targetType: 'user', label: 'Ada' }).body).toContain(
      'your account',
    );
  });

  it('shows a removed message without its text or media', () => {
    const message = {
      id: 'm',
      content: 'hi',
      media: [{ url: 'x' }],
      isDeleted: true,
    };
    expect(withoutRemoved(message as unknown as Message)).toMatchObject({
      content: null,
      media: null,
    });
    const kept = { ...message, isDeleted: false } as unknown as Message;
    expect(withoutRemoved(kept)).toBe(kept);
  });
});
