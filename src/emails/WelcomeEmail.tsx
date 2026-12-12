import {
  Body,
  Container,
  Head,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components';
import type { ReactNode } from 'react';

import { EMAIL_ASSETS, emailAssetSrc } from './assets';
import { brand } from './theme';

// The welcome email, from the Figma design "Welcome Email" (ECM file, node
// 1:24495). Sent once, when an account's email is first verified
const c = {
  pageTop: '#f7fcff',
  pageMid: '#fffefa',
  black: '#000000',
  ink: '#1a1a25',
  body: '#555555',
  muted: '#999999',
  orange: '#f19026',
  tint: '#fef3e2',
  border: '#f0f0f0',
  divider: '#f5f5f5',
  footer: '#bbbbbb',
  footerLink: '#aaaaaa',
  dot: '#756657',
  white: '#ffffff',
};

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

const Mart = () => <span style={{ color: c.orange }}>Mart</span>;

export const WELCOME_STEPS = [
  {
    icon: EMAIL_ASSETS.iconBag,
    title: 'Browse campus deals',
    text: 'Great deals from students.',
  },
  {
    icon: EMAIL_ASSETS.iconBag,
    title: 'Buy your first product',
    text: 'Great deals from students.',
  },
  {
    icon: EMAIL_ASSETS.iconPlus,
    title: 'List your first item',
    text: 'Snap, price and start earning.',
  },
] as const;

// A table row of cells, the email-safe way to lay things side by side
const Row = ({ children }: { children: ReactNode }) => (
  <table role="presentation" cellPadding={0} cellSpacing={0} width="100%">
    <tbody>
      <tr>{children}</tr>
    </tbody>
  </table>
);

const Step = ({
  icon,
  title,
  text,
  n,
  divider,
}: (typeof WELCOME_STEPS)[number] & { n: number; divider: boolean }) => (
  <tr>
    <td
      style={{
        borderTop: divider ? `1px solid ${c.divider}` : undefined,
        padding: 16,
      }}
    >
      <Row>
        <td width={40} data-skip-in-text style={{ paddingRight: 14 }}>
          <div
            style={{
              backgroundColor: c.tint,
              borderRadius: 12,
              height: 40,
              lineHeight: 0,
              textAlign: 'center',
              width: 40,
            }}
          >
            <Img
              src={emailAssetSrc(icon)}
              width={20}
              height={20}
              alt=""
              style={{ display: 'inline-block', marginTop: 10 }}
            />
          </div>
        </td>
        <td>
          <Text
            style={{
              color: c.ink,
              fontSize: 14,
              fontWeight: 700,
              lineHeight: '17px',
              margin: '0 0 3px',
            }}
          >
            {title}
          </Text>
          <Text
            style={{
              color: c.muted,
              fontSize: 12,
              lineHeight: '15px',
              margin: 0,
            }}
          >
            {text}
          </Text>
        </td>
        <td
          width={24}
          data-skip-in-text
          style={{
            color: c.orange,
            fontSize: 13,
            fontWeight: 600,
            textAlign: 'right',
          }}
        >
          {String(n).padStart(2, '0')}
        </td>
      </Row>
    </td>
  </tr>
);

export interface WelcomeEmailProps {
  firstName?: string | null;
}

export const WelcomeEmail = ({ firstName }: WelcomeEmailProps) => (
  <Html lang="en">
    <Head>
      <meta name="color-scheme" content="light" />
      <meta name="supported-color-schemes" content="light" />
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap"
      />
    </Head>
    <Preview>
      Your account is all set. Buy, sell and discover everything around campus.
    </Preview>
    <Body
      style={{
        backgroundColor: c.pageTop,
        backgroundImage: `linear-gradient(135deg, ${c.pageTop} 0%, ${c.pageMid} 54%, ${c.pageTop} 85%)`,
        fontFamily: font,
        margin: 0,
        padding: 0,
      }}
    >
      <Container style={{ width: '100%', maxWidth: 480 }}>
        {/* Header: bag icon and the wordmark */}
        <Section style={{ padding: '36px 32px 20px' }}>
          <table role="presentation" cellPadding={0} cellSpacing={0}>
            <tbody>
              <tr>
                <td data-skip-in-text style={{ paddingRight: 4 }}>
                  <Img
                    src={emailAssetSrc(EMAIL_ASSETS.iconBag)}
                    width={20}
                    height={20}
                    alt=""
                  />
                </td>
                <td
                  style={{
                    color: c.black,
                    fontSize: 16,
                    fontWeight: 700,
                    lineHeight: '19px',
                  }}
                >
                  Ecampus
                  <Mart />
                </td>
              </tr>
            </tbody>
          </table>
        </Section>

        <Section style={{ padding: '0 20px' }}>
          <Section
            style={{
              backgroundColor: c.white,
              border: '1px solid #f3f1ee',
              borderRadius: 28,
              boxShadow: '0 4px 18px rgba(0, 0, 0, 0.06)',
            }}
          >
            <Img
              src={emailAssetSrc(EMAIL_ASSETS.welcomeHero)}
              width="100%"
              alt=""
              style={{
                borderRadius: '28px 28px 0 0',
                display: 'block',
                height: 'auto',
                maxWidth: '100%',
              }}
            />

            <Section style={{ padding: 24 }}>
              {/* Badge */}
              <table
                role="presentation"
                cellPadding={0}
                cellSpacing={0}
                style={{ backgroundColor: c.tint, borderRadius: 20 }}
              >
                <tbody>
                  <tr>
                    <td
                      data-skip-in-text
                      style={{ padding: '6px 6px 6px 12px', lineHeight: 0 }}
                    >
                      <Img
                        src={emailAssetSrc(EMAIL_ASSETS.iconVerified)}
                        width={16}
                        height={16}
                        alt=""
                      />
                    </td>
                    <td
                      style={{
                        color: c.orange,
                        fontSize: 11,
                        fontWeight: 600,
                        letterSpacing: '0.2px',
                        lineHeight: '13px',
                        padding: '6px 12px 6px 0',
                      }}
                    >
                      EMAIL VERIFIED
                    </td>
                  </tr>
                </tbody>
              </table>

              <Text
                style={{
                  color: c.black,
                  fontSize: 24,
                  fontWeight: 700,
                  lineHeight: '32px',
                  margin: '20px 0 12px',
                }}
              >
                Welcome to Ecampus
                <Mart />
              </Text>
              <Text
                style={{
                  color: c.body,
                  fontSize: 14,
                  lineHeight: '22px',
                  margin: 0,
                }}
              >
                Hi {firstName || 'there'}, your account is all set. Buy, sell
                and discover everything you need around campus, all in one
                place.
              </Text>

              {/* Button */}
              <Section style={{ padding: '20px 0' }}>
                <Link
                  href={brand.site}
                  style={{
                    backgroundColor: c.orange,
                    borderRadius: 26,
                    color: c.white,
                    display: 'block',
                    fontSize: 16,
                    fontWeight: 600,
                    lineHeight: '52px',
                    textAlign: 'center',
                    textDecoration: 'none',
                  }}
                >
                  Start exploring
                  <span
                    data-skip-in-text
                    style={{
                      backgroundColor: 'rgba(255, 255, 255, 0.15)',
                      borderRadius: 14,
                      display: 'inline-block',
                      height: 28,
                      lineHeight: 0,
                      textAlign: 'center',
                      marginLeft: 10,
                      verticalAlign: 'middle',
                      width: 28,
                    }}
                  >
                    <Img
                      src={emailAssetSrc(EMAIL_ASSETS.iconArrow)}
                      width={16}
                      height={16}
                      alt=""
                      style={{ display: 'inline-block', marginTop: 6 }}
                    />
                  </span>
                </Link>
              </Section>

              {/* Steps */}
              <Row>
                <td
                  style={{
                    color: c.ink,
                    fontSize: 15,
                    fontWeight: 700,
                    lineHeight: '18px',
                  }}
                >
                  Get started in 3 steps
                </td>
                <td
                  style={{
                    color: c.muted,
                    fontSize: 12,
                    lineHeight: '15px',
                    textAlign: 'right',
                  }}
                >
                  Takes ~2 mins
                </td>
              </Row>
              <table
                role="presentation"
                cellPadding={0}
                cellSpacing={0}
                width="100%"
                style={{
                  border: `1px solid ${c.border}`,
                  borderCollapse: 'separate',
                  borderRadius: 16,
                  margin: '16px 0 20px',
                }}
              >
                <tbody>
                  {WELCOME_STEPS.map((step, i) => (
                    <Step
                      key={step.title}
                      {...step}
                      n={i + 1}
                      divider={i > 0}
                    />
                  ))}
                </tbody>
              </table>

              {/* Help */}
              <table
                role="presentation"
                cellPadding={0}
                cellSpacing={0}
                width="100%"
                style={{
                  border: `1px solid ${c.border}`,
                  borderCollapse: 'separate',
                  borderRadius: 16,
                }}
              >
                <tbody>
                  <tr>
                    <td style={{ padding: 20 }}>
                      <Row>
                        <td
                          width={24}
                          data-skip-in-text
                          style={{ paddingRight: 14, verticalAlign: 'top' }}
                        >
                          <Img
                            src={emailAssetSrc(EMAIL_ASSETS.iconHelp)}
                            width={24}
                            height={24}
                            alt=""
                          />
                        </td>
                        <td style={{ verticalAlign: 'top' }}>
                          <Text
                            style={{
                              color: c.ink,
                              fontSize: 14,
                              fontWeight: 700,
                              lineHeight: '17px',
                              margin: '0 0 6px',
                            }}
                          >
                            Need help?
                          </Text>
                          <Text
                            style={{
                              color: c.body,
                              fontSize: 13,
                              lineHeight: '20px',
                              margin: '0 0 6px',
                            }}
                          >
                            Our support team is always around. Reach us at
                          </Text>
                          <Link
                            href={`mailto:${brand.support}`}
                            style={{
                              color: c.orange,
                              fontSize: 13,
                              fontWeight: 600,
                              lineHeight: '16px',
                              textDecoration: 'none',
                            }}
                          >
                            {brand.support}
                          </Link>
                        </td>
                      </Row>
                    </td>
                  </tr>
                </tbody>
              </table>
            </Section>
          </Section>
        </Section>

        {/* Footer */}
        <Section style={{ padding: '20px 20px 40px', textAlign: 'center' }}>
          <Text
            style={{
              color: c.footer,
              fontSize: 11,
              lineHeight: '13px',
              margin: '0 0 8px',
            }}
          >
            © {new Date().getFullYear()} {brand.name}. All rights reserved.
          </Text>
          <Text
            style={{
              color: c.footerLink,
              fontSize: 11,
              lineHeight: '13px',
              margin: 0,
            }}
          >
            <Link
              href={brand.privacyUrl}
              style={{ color: c.footerLink, textDecoration: 'none' }}
            >
              Privacy Policy
            </Link>
            <span style={{ color: c.dot, padding: '0 8px' }}>·</span>
            <Link
              href={brand.termsUrl}
              style={{ color: c.footerLink, textDecoration: 'none' }}
            >
              Terms
            </Link>
          </Text>
        </Section>
      </Container>
    </Body>
  </Html>
);

WelcomeEmail.PreviewProps = { firstName: null } satisfies WelcomeEmailProps;

export default WelcomeEmail;
