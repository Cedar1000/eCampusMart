// The brand, from the landing page's styles
// (https://ecampus-mart-landing-page.vercel.app). Every email template reads
// these, so a brand change happens here
export const theme = {
  colors: {
    ink: '#20211f', // body text
    muted: '#777875', // secondary text, footer
    orange: '#ff8616', // buttons, "Mart" in the wordmark, the logo tile
    orangeDeep: '#f4770c', // small capitals above headings, links
    cream: '#fff5e9', // card backgrounds
    line: '#f0dec7', // card borders
    green: '#12231e', // dark sections
    wash: '#fff7ed', // the hero's tint, used for the header band
    white: '#ffffff',
    page: '#f6f5f1', // behind the email
  },
  // Geist loads in Apple Mail and some others; the rest fall back to Arial
  font: "Geist, 'Geist Fallback', Arial, Helvetica, sans-serif",
  mono: "'Geist Mono', 'SFMono-Regular', Menlo, Consolas, monospace",
  radius: { card: '23px', pill: '999px', tile: '11px' },
  width: 560,
} as const;

export const brand = {
  name: 'EcampusMart',
  site: 'https://ecampus-mart-landing-page.vercel.app',
  footerLinks: ['Explore', 'Orders', 'Sell', 'Chats', 'Wallet'],
  support: 'support@ecampusmart.com',
  // The welcome email's footer. The site has no such pages yet: point these
  // at the real ones when they exist
  privacyUrl: 'https://ecampus-mart-landing-page.vercel.app',
  termsUrl: 'https://ecampus-mart-landing-page.vercel.app',
} as const;

// Buttons that open a screen in the app go to APP_LINK_URL + a path, e.g.
// https://app.ecampusmart.com/orders/<id>. Until the app has such a link,
// they open the site
export const appLink = (path: string) => {
  const base = process.env.APP_LINK_URL?.replace(/\/$/, '');

  return base ? `${base}${path}` : brand.site;
};
