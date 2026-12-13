import { join } from 'path';

// Images the emails show, in src/emails/static (the build copies them into
// dist). Sent emails carry them as inline attachments ("cid:logo.png"), so
// nothing has to be hosted. Set EMAIL_ASSETS_URL to load them from a URL
// instead; the preview server sets it to /static
export const EMAIL_ASSETS = {
  logo: 'logo.png',
  iconCode: 'icon-code.png',
  iconShield: 'icon-shield.png',
  welcomeHero: 'welcome-hero.png',
  iconBag: 'icon-bag.png',
  iconVerified: 'icon-verified.png',
  iconArrow: 'icon-arrow.png',
  iconPlus: 'icon-plus.png',
  iconHelp: 'icon-help.png',
  walletHero: 'wallet-hero.png',
  iconWallet: 'icon-wallet.png',
  iconArrowSm: 'icon-arrow-sm.png',
  iconShieldAlert: 'icon-shield-alert.png',
  subscriptionHero: 'subscription-hero.jpg',
  iconCheck: 'icon-check.png',
  iconWalletMoney: 'icon-wallet-money.png',
  iconShop: 'icon-shop.png',
  renewalIssueHero: 'renewal-issue-hero.jpg',
  iconWarning: 'icon-warning.png',
  iconClock: 'icon-clock.png',
  orderPlacedHero: 'order-placed-hero.jpg',
  iconLocation: 'icon-location.png',
  iconStar: 'icon-star.png',
  orderCancelledHero: 'order-cancelled-hero.jpg',
  subscriptionCancelledHero: 'subscription-cancelled-hero.jpg',
} as const;

export type EmailAsset = (typeof EMAIL_ASSETS)[keyof typeof EMAIL_ASSETS];

export const emailAssetSrc = (file: EmailAsset) => {
  const base = process.env.EMAIL_ASSETS_URL;

  return base ? `${base.replace(/\/$/, '')}/${file}` : `cid:${file}`;
};

export const emailAssetPath = (file: string) => join(__dirname, 'static', file);

// The inline attachments an email's HTML refers to with cid:
export const inlineAttachmentsFor = (html: string) => {
  const files = new Set(
    [...html.matchAll(/cid:([\w.-]+)/g)]
      .map((m) => m[1])
      .filter((f): f is EmailAsset =>
        (Object.values(EMAIL_ASSETS) as string[]).includes(f),
      ),
  );

  return [...files].map((file) => ({
    filename: file,
    path: emailAssetPath(file),
    cid: file,
    contentDisposition: 'inline' as const,
  }));
};
