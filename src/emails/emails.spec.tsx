import {
  emailChangeCodeEmail,
  emailChangedEmail,
  pinResetCodeEmail,
  storeNoticeEmail,
  verificationCodeEmail,
} from '.';
import { renderForTest } from './send-email.mock';
import { theme } from './theme';

describe('email templates', () => {
  const codeEmails = [
    [
      'verification',
      verificationCodeEmail('Ada', 482913, '2 hours'),
      '2 hours',
    ],
    ['email change', emailChangeCodeEmail('Ada', 482913, 10), '10 minutes'],
    ['PIN reset', pinResetCodeEmail('Ada', '482913'), '10 minutes'],
  ] as const;

  it.each(codeEmails)(
    'shows the %s code and when it expires, in HTML and plain text',
    (_name, email, expiresIn) => {
      const { html, text } = renderForTest(email);

      for (const body of [html, text]) {
        expect(body).toContain('482913');
        expect(body).toContain(`expires in ${expiresIn}`);
        expect(body).toContain('Hi Ada');
      }
    },
  );

  it('leaves the logo tile out of the plain text', () => {
    const { text } = renderForTest(pinResetCodeEmail('Ada', '000111'));

    expect(text).not.toContain('→');
  });

  it('has the brand: wordmark, orange and the footer', () => {
    const { html, text } = renderForTest(
      verificationCodeEmail('Ada', 1, '2 hours'),
    );

    expect(html).toContain(theme.colors.orange);
    expect(text).toContain('EcampusMart');
    expect(text).toContain('Explore · Orders · Sell · Chats · Wallet');
  });

  it("greets someone without a name as 'there'", () => {
    const { text } = renderForTest(pinResetCodeEmail(null, '000111'));

    expect(text).toContain('Hi there');
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('null');
  });

  it('tells the old address the email changed, with a warning', () => {
    const { text } = renderForTest(emailChangedEmail('Ada', 'new@b.com'));

    expect(text.toLowerCase()).toContain('your email was changed');
    expect(text).toContain('new@b.com');
    expect(text).toContain("If you didn't make this change");
  });

  it('shows store notices with every paragraph', () => {
    const { text } = renderForTest(
      storeNoticeEmail({
        firstName: 'Ada',
        eyebrow: 'Free plan',
        heading: 'Your free plan has started',
        message: [
          'Your free plan for Ada Cuts has started.',
          'It runs until 1 Jan.',
        ],
      }),
    );

    expect(text.toLowerCase()).toContain('your free plan has started');
    expect(text).toContain('Ada Cuts');
    expect(text).toContain('It runs until 1 Jan.');
  });
});
