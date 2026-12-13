import {
  emailChangeCodeEmail,
  emailChangedEmail,
  pinResetCodeEmail,
  storeNoticeEmail,
  verificationCodeEmail,
  orderCancelledEmail,
  orderPlacedEmail,
  renewalIssueEmail,
  subscriptionCancelledEmail,
  subscriptionSuccessEmail,
  walletFundedEmail,
  welcomeEmail,
} from '.';
import {
  lagosDateTime,
  nairaShort,
  nairaWithKobo,
  paymentMethodLabel,
  splitNaira,
} from './format';
import { renderForTest } from './send-email.mock';
import { existsSync } from 'fs';
import { inlineAttachmentsFor } from './assets';
import { HERO_WIDTH } from './components/HeroImage';
import { OrderCancelledEmail } from './OrderCancelledEmail';
import { OrderPlacedEmail } from './OrderPlacedEmail';
import { WalletFundedEmail } from './WalletFundedEmail';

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

  it('shows the code as one box per digit, keeping a leading zero', () => {
    const { html, text } = renderForTest(pinResetCodeEmail('Ada', '042137'));

    const boxes = [...html.matchAll(/font-size:28px[^>]*>(\d)</g)].map(
      (m) => m[1],
    );
    expect(boxes).toEqual(['0', '4', '2', '1', '3', '7']);
    // In one piece for the plain text, not digit by digit
    expect(text).toContain('Your code: 042137');
    expect(text).not.toMatch(/0\s+4\s+2\s+1\s+3\s+7/);
  });

  it('follows the design: logo, icons, copyright and no old footer', () => {
    const { html, text } = renderForTest(
      verificationCodeEmail('Ada', '482191', '2 hours'),
    );

    expect(html).toContain('src="cid:logo.png"');
    expect(html).toContain('src="cid:icon-code.png"');
    expect(html).toContain('src="cid:icon-shield.png"');
    expect(html).toContain('#f19026');
    expect(text).toContain('Verify your email');
    expect(text).toContain("Didn't request this?");
    expect(text).toContain('EcampusMart. All rights reserved.');
    expect(text).not.toContain('Explore · Orders');
  });

  it('attaches exactly the images the email uses, from files that exist', () => {
    const { html } = renderForTest(pinResetCodeEmail('Ada', '000111'));
    const attachments = inlineAttachmentsFor(html);

    expect(attachments.map((a) => a.cid).sort()).toEqual([
      'icon-code.png',
      'icon-shield.png',
      'logo.png',
    ]);
    for (const a of attachments) expect(existsSync(a.path)).toBe(true);
  });

  it('loads the images from EMAIL_ASSETS_URL when it is set', () => {
    process.env.EMAIL_ASSETS_URL = 'https://cdn.example.com/email/';
    try {
      const { html } = renderForTest(pinResetCodeEmail('Ada', '000111'));
      expect(html).toContain('src="https://cdn.example.com/email/logo.png"');
      expect(inlineAttachmentsFor(html)).toEqual([]);
    } finally {
      delete process.env.EMAIL_ASSETS_URL;
    }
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

  it('welcomes with the design: badge, button, 3 steps, help and footer', () => {
    const { html, text } = renderForTest(welcomeEmail('Ada'));

    expect(text).toContain('EMAIL VERIFIED');
    expect(text).toContain('Hi Ada, your account is all set.');
    expect(text).toContain('Start exploring');
    expect(text).toContain('Get started in 3 steps');
    for (const step of [
      'Browse campus deals',
      'Buy your first product',
      'List your first item',
    ]) {
      expect(text).toContain(step);
    }
    expect(text).toContain('support@ecampusmart.com');
    expect(html).toContain('href="mailto:support@ecampusmart.com"');
    expect(text).toContain('Privacy Policy');
    expect(text).not.toContain('Unsubscribe');
    expect(text).not.toContain('null');
  });

  it('attaches every image the welcome email shows, from files that exist', () => {
    const { html } = renderForTest(welcomeEmail(null));
    const attachments = inlineAttachmentsFor(html);

    expect(attachments.map((a) => a.cid).sort()).toEqual([
      'icon-arrow.png',
      'icon-bag.png',
      'icon-help.png',
      'icon-plus.png',
      'icon-verified.png',
      'welcome-hero.png',
    ]);
    for (const a of attachments) expect(existsSync(a.path)).toBe(true);
    expect(renderForTest(welcomeEmail(null)).text).toContain('Hi there');
  });

  const funded = (amount = 2500000) =>
    walletFundedEmail({
      firstName: 'Ada',
      amount,
      balance: 3845000,
      reference: 'ECM-48291-7730',
      method: 'Bank transfer',
      paidAt: new Date('2026-10-13T15:08:00Z'),
    });

  it('shows the wallet top-up receipt as designed', () => {
    const { html, text } = renderForTest(funded());

    expect(text).toContain('Payment successful');
    expect(text).toContain('Your wallet has been funded');
    expect(text).toContain('Hi Ada');
    expect(html).toContain('₦25,000<span');
    expect(text).toContain('₦25,000.00');
    expect(text).toContain('₦38,450.00');
    expect(text).toContain('+₦25,000');
    expect(text).toContain('Bank transfer');
    expect(text).toContain('ECM-48291-7730');
    expect(text).toContain('Oct 13, 2026 · 4:08 PM');
    expect(text).toContain("Didn't make this transaction?");
    expect(html).toContain('href="mailto:support@ecampusmart.com"');
    expect(text).not.toContain('Unsubscribe');
  });

  it('attaches every image the receipt shows, from files that exist', () => {
    const { html } = renderForTest(funded());
    const attachments = inlineAttachmentsFor(html);

    expect(attachments.map((a) => a.cid).sort()).toEqual([
      'icon-arrow-sm.png',
      'icon-shield-alert.png',
      'icon-wallet.png',
      'logo.png',
      'wallet-hero.png',
    ]);
    for (const a of attachments) expect(existsSync(a.path)).toBe(true);
  });

  it('formats money and time the way the receipt shows them', () => {
    expect(splitNaira(2500050)).toEqual({ naira: '₦25,000', kobo: '.50' });
    expect(nairaWithKobo(3845000)).toBe('₦38,450.00');
    expect(nairaShort(2500000)).toBe('₦25,000');
    expect(nairaShort(2500050)).toBe('₦25,000.50');
    // Lagos is UTC+1
    expect(lagosDateTime(new Date('2026-10-13T23:30:00Z'))).toBe(
      'Oct 14, 2026 · 12:30 AM',
    );
    expect(paymentMethodLabel('card')).toBe('Card');
    expect(paymentMethodLabel('something_new')).toBe('Paystack');
    expect(paymentMethodLabel(undefined)).toBe('Paystack');
  });

  it('shows a store without a logo by its first letter, and skips empty parts', () => {
    const { html, text } = renderForTest(
      subscriptionSuccessEmail({
        firstName: null,
        plan: 'yearly',
        amount: 900000,
        store: {
          name: 'ada cuts',
          logo: null,
          campus: null,
          description: null,
        },
      }),
    );

    expect(text).toContain('Hi there');
    expect(text).toContain('Yearly plan');
    expect(text).toContain('₦9,000 per year');
    expect(html).toMatch(/>A<\/div>/);
    expect(text).not.toContain('null');
    expect(
      inlineAttachmentsFor(html)
        .map((a) => a.cid)
        .sort(),
    ).toEqual([
      'icon-check.png',
      'icon-shop.png',
      'icon-wallet-money.png',
      'logo.png',
      'subscription-hero.jpg',
    ]);
    for (const a of inlineAttachmentsFor(html)) {
      expect(existsSync(a.path)).toBe(true);
    }
  });

  it('confirms an order to the buyer, with every image attached', () => {
    const { html, text } = renderForTest(
      orderPlacedEmail({
        firstName: null,
        product: { name: 'Oraimo charger', image: null },
        quantity: 1,
        amount: 750000,
        orderUrl: 'https://ecampus-mart-landing-page.vercel.app',
      }),
    );

    expect(text).toContain('Order placed');
    expect(text).toContain("Hi there, we've received your order. We'll");
    expect(text).toContain('Oraimo charger');
    expect(text).toContain('₦7,500.00');
    expect(text).toContain('View order');
    // No delivery time saved: still says what happens
    expect(text).toContain('collect it within their delivery time');
    expect(text).toContain('support@ecampusmart.com');
    expect(text).not.toContain('null');
    expect(
      inlineAttachmentsFor(html)
        .map((a) => a.cid)
        .sort(),
    ).toEqual([
      'icon-arrow-sm.png',
      'icon-bag.png',
      'icon-help.png',
      'icon-location.png',
      'icon-star.png',
      'logo.png',
      'order-placed-hero.jpg',
    ]);
    for (const a of inlineAttachmentsFor(html)) {
      expect(existsSync(a.path)).toBe(true);
    }
  });

  it('shows a cancelled order with the same parts as a placed one', () => {
    const { html, text } = renderForTest(
      orderCancelledEmail({
        firstName: 'Ada',
        cancelledBy: 'seller',
        product: { name: 'Oraimo charger', image: null },
        quantity: 2,
        amount: 1500000,
        orderUrl: 'https://ecampus-mart-landing-page.vercel.app',
        orderCode: null,
      }),
    );

    expect(text).toContain(
      'Hi Ada, the seller cancelled your order before handover.',
    );
    expect(text).toContain('Quantity: 2');
    expect(text).toContain('₦15,000.00');
    expect(text).toContain('Nothing to collect');
    expect(text).toContain('Still want it?');
    expect(text).toContain('support@ecampusmart.com');
    expect(text).not.toContain('null');
    expect(
      inlineAttachmentsFor(html)
        .map((a) => a.cid)
        .sort(),
    ).toEqual([
      'icon-arrow-sm.png',
      'icon-bag.png',
      'icon-help.png',
      'icon-location.png',
      'logo.png',
      'order-cancelled-hero.jpg',
    ]);
    for (const a of inlineAttachmentsFor(html)) {
      expect(existsSync(a.path)).toBe(true);
    }
  });

  it('warns that a failed renewal will be retried, then cancelled', () => {
    const { html, text } = renderForTest(
      renewalIssueEmail({
        firstName: 'Ada',
        storeName: "Daniel's Plug",
        amount: '₦900',
      }),
    );

    expect(text).toContain('Issue with your subscription renewal');
    expect(text).toContain("We'll try your card again");
    expect(text).toContain('the subscription will be cancelled');
    expect(text).toContain('Your services are paused');
    expect(
      inlineAttachmentsFor(html)
        .map((a) => a.cid)
        .sort(),
    ).toEqual([
      'icon-clock.png',
      'icon-shop.png',
      'icon-warning.png',
      'logo.png',
      'renewal-issue-hero.jpg',
    ]);
  });

  it('tells the seller the subscription was cancelled after the retries', () => {
    const { html, text } = renderForTest(
      subscriptionCancelledEmail({
        firstName: null,
        storeName: "Daniel's Plug",
        amount: '₦900',
      }),
    );

    expect(text).toContain('Subscription cancelled');
    expect(text).toContain('Your subscription has been cancelled');
    expect(text).toContain(
      "Hi there, we tried a few times to charge ₦900 to renew your Daniel's Plug subscription",
    );
    expect(text).toContain("You won't be charged again");
    expect(text).toContain('Your services are no longer listed');
    expect(text).toContain('choose a plan in the EcampusMart app');
    expect(
      inlineAttachmentsFor(html)
        .map((a) => a.cid)
        .sort(),
    ).toEqual([
      'icon-shop.png',
      'icon-warning.png',
      'logo.png',
      'subscription-cancelled-hero.jpg',
    ]);
    for (const a of inlineAttachmentsFor(html)) {
      expect(existsSync(a.path)).toBe(true);
    }
  });
  // A percentage width lets clients that ignore CSS draw the 2x hero at full
  // size, wider than the card
  it.each([
    [
      'subscription success',
      subscriptionSuccessEmail({
        plan: 'monthly',
        amount: 90000,
        store: { name: 'Store' },
      }),
    ],
    [
      'subscription renewed',
      subscriptionSuccessEmail({
        renewal: true,
        activeUntil: '13 January 2027',
        plan: 'monthly',
        amount: 90000,
        store: { name: 'Store' },
      }),
    ],
    ['welcome', welcomeEmail('Ada')],
    ['wallet funded', walletFundedEmail(WalletFundedEmail.PreviewProps)],
    ['order placed', orderPlacedEmail(OrderPlacedEmail.PreviewProps)],
    ['order cancelled', orderCancelledEmail(OrderCancelledEmail.PreviewProps)],
    [
      'renewal issue',
      renewalIssueEmail({ storeName: 'Store', amount: '₦900' }),
    ],
    [
      'subscription cancelled',
      subscriptionCancelledEmail({ storeName: 'Store', amount: '₦900' }),
    ],
  ])('keeps the %s hero within the card', (_name, email) => {
    const { html } = renderForTest(email);
    const hero = html.match(/<img[^>]*-hero\.(?:jpg|png)[^>]*>/)?.[0] ?? '';

    expect(hero).toContain(`width="${HERO_WIDTH}"`);
    expect(hero).not.toContain('width="100%"');
    expect(hero).toContain('max-width:100%');
    expect(hero).toContain('width:100%');
    expect(hero).toContain('height:auto');
  });
});
