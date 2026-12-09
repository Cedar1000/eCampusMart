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
} as const;
