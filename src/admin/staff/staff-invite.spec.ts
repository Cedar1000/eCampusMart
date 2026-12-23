import { renderForTest } from 'src/emails/send-email.mock';
import { staffInviteEmail } from 'src/emails';
import {
  hashInviteToken,
  INVITE_DAYS,
  inviteLink,
  newInvite,
} from './staff-invite';

describe('staff invites', () => {
  const saved = process.env.ADMIN_APP_URL;
  afterEach(() => {
    process.env.ADMIN_APP_URL = saved;
  });

  it('makes a random token, stores only its hash, and expires in 7 days', () => {
    const now = Date.UTC(2026, 11, 22);
    const a = newInvite(now);
    const b = newInvite(now);

    expect(a.token).not.toBe(b.token);
    expect(a.token).toMatch(/^[\w-]{43}$/);
    expect(a.tokenHash).toBe(hashInviteToken(a.token));
    expect(a.tokenHash).not.toContain(a.token);
    expect(a.expiresAt.getTime() - now).toBe(INVITE_DAYS * 86_400_000);
  });

  it('links to the web app, which defaults to the Pages site', () => {
    delete process.env.ADMIN_APP_URL;
    expect(inviteLink('abc')).toBe(
      'https://ecampusmart-admin.pages.dev/set-password?token=abc',
    );

    process.env.ADMIN_APP_URL = 'http://localhost:5173/';
    expect(inviteLink('a+b')).toBe(
      'http://localhost:5173/set-password?token=a%2Bb',
    );
  });

  it('emails the link and says two-factor comes at first sign-in', () => {
    const { html, text } = renderForTest(
      staffInviteEmail({
        name: 'Kemi Ade',
        role: 'Moderator',
        link: 'https://admin.test/set-password?token=t0k',
        expiresInDays: 7,
      }),
    );

    expect(html).toContain('href="https://admin.test/set-password?token=t0k"');
    expect(text).toContain('Hi Kemi');
    expect(text).toContain('Moderator account');
    expect(text).toContain('two-factor');
    expect(text).toContain('expires in 7 days');
  });
});
