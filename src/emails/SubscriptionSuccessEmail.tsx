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

import { EMAIL_ASSETS, emailAssetSrc, type EmailAsset } from './assets';
import { nairaShort } from './format';
import { brand } from './theme';

// A paid subscription or a renewal, from the Figma design "Subscription
// Successful" (ECM file, node 1:24556)
const c = {
  pageTop: '#f7fcff',
  pageMid: '#fffefa',
  ink: '#1a1a1a',
  body: '#6b7280',
  muted: '#9ca3af',
  orange: '#f19026',
  orangeTint: '#fdf3e8', // #f19026 at 8% on white
  greenTint: '#eef9f1', // #34c759 at 8% on white
  planBg: '#fef8f0',
  descBg: '#f9fafb',
  divider: '#f3f4f6',
  white: '#ffffff',
};

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

// A 32px tinted tile with an 18px icon, then a section title
const SectionTitle = ({
  icon,
  children,
}: {
  icon: EmailAsset;
  children: ReactNode;
}) => (
  <table role="presentation" cellPadding={0} cellSpacing={0}>
    <tbody>
      <tr>
        <td data-skip-in-text style={{ paddingRight: 8 }}>
          <div
            style={{
              backgroundColor: c.orangeTint,
              borderRadius: 8,
              height: 32,
              lineHeight: 0,
              textAlign: 'center',
              width: 32,
            }}
          >
            <Img
              src={emailAssetSrc(icon)}
              width={18}
              height={18}
              alt=""
              style={{ display: 'inline-block', marginTop: 7 }}
            />
          </div>
        </td>
        <td
          style={{
            color: c.ink,
            fontSize: 14,
            fontWeight: 600,
            lineHeight: '17px',
          }}
        >
          {children}
        </td>
      </tr>
    </tbody>
  </table>
);

export interface SubscriptionSuccessEmailProps {
  firstName?: string | null;
  // A renewal rather than a new subscription
  renewal?: boolean;
  plan: 'monthly' | 'yearly';
  // Kobo, what was charged
  amount: number;
  // For a renewal: e.g. "13 November 2026"
  activeUntil?: string;
  store: {
    name: string;
    logo?: string | null;
    campus?: string | null;
    description?: string | null;
  };
}

export const SubscriptionSuccessEmail = ({
  firstName,
  renewal = false,
  plan,
  amount,
  activeUntil,
  store,
}: SubscriptionSuccessEmailProps) => {
  const period = plan === 'yearly' ? 'year' : 'month';
  const heading = renewal ? 'Subscription renewed' : 'Subscription successful';
  const message = renewal
    ? `your subscription has been renewed and your service stays active on ${brand.name}${activeUntil ? ` until ${activeUntil}` : ''}.`
    : `your subscription is confirmed and your service is now active on ${brand.name}. Enjoy!`;

  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap"
        />
      </Head>
      <Preview>{`${heading}: ${store.name} is active on ${brand.name}`}</Preview>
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
          <Section style={{ padding: '30px 32px 16px' }}>
            <Img
              src={emailAssetSrc(EMAIL_ASSETS.logo)}
              width={130}
              height={38}
              alt={brand.name}
            />
          </Section>

          <Section style={{ padding: '0 20px' }}>
            <Section
              style={{
                backgroundColor: c.white,
                border: '1px solid #f3f1ee',
                borderRadius: 30,
                boxShadow: '0 4px 18px rgba(0, 0, 0, 0.06)',
              }}
            >
              <Img
                src={emailAssetSrc(EMAIL_ASSETS.subscriptionHero)}
                width="100%"
                alt=""
                style={{
                  borderRadius: '30px 30px 0 0',
                  display: 'block',
                  height: 'auto',
                  maxWidth: '100%',
                }}
              />

              {/* Confirmation */}
              <Section
                style={{ padding: '24px 30px 20px', textAlign: 'center' }}
              >
                <div
                  data-skip-in-text
                  style={{
                    backgroundColor: c.greenTint,
                    borderRadius: 24,
                    height: 48,
                    lineHeight: 0,
                    margin: '0 auto 8px',
                    textAlign: 'center',
                    width: 48,
                  }}
                >
                  <Img
                    src={emailAssetSrc(EMAIL_ASSETS.iconCheck)}
                    width={28}
                    height={28}
                    alt=""
                    style={{ display: 'inline-block', marginTop: 10 }}
                  />
                </div>
                <Text
                  style={{
                    color: c.ink,
                    fontSize: 21,
                    fontWeight: 700,
                    lineHeight: '27px',
                    margin: '0 0 8px',
                  }}
                >
                  {heading}
                </Text>
                <Text
                  style={{
                    color: c.body,
                    fontSize: 14,
                    lineHeight: '22px',
                    margin: 0,
                  }}
                >
                  Hi {firstName || 'there'}, {message}
                </Text>
              </Section>

              {/* Payment summary */}
              <Section
                style={{
                  borderTop: `1px solid ${c.divider}`,
                  padding: '20px 24px',
                }}
              >
                <SectionTitle icon={EMAIL_ASSETS.iconWalletMoney}>
                  Payment summary
                </SectionTitle>
                <table
                  role="presentation"
                  cellPadding={0}
                  cellSpacing={0}
                  width="100%"
                  style={{
                    backgroundColor: c.planBg,
                    borderRadius: 12,
                    marginTop: 12,
                  }}
                >
                  <tbody>
                    <tr>
                      <td style={{ padding: '12px 14px' }}>
                        <Text
                          style={{
                            color: c.ink,
                            fontSize: 13,
                            fontWeight: 600,
                            lineHeight: '16px',
                            margin: '0 0 2px',
                          }}
                        >
                          {plan === 'yearly' ? 'Yearly' : 'Monthly'} plan
                        </Text>
                        <Text
                          style={{
                            color: c.muted,
                            fontSize: 11,
                            lineHeight: '13px',
                            margin: 0,
                          }}
                        >
                          {nairaShort(amount)} per {period}
                        </Text>
                      </td>
                      <td
                        style={{
                          color: c.orange,
                          fontSize: 18,
                          fontWeight: 700,
                          lineHeight: '22px',
                          padding: '12px 14px',
                          textAlign: 'right',
                        }}
                      >
                        {nairaShort(amount)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </Section>

              {/* Store */}
              <Section
                style={{
                  borderTop: `1px solid ${c.divider}`,
                  padding: '20px 24px 24px',
                }}
              >
                <SectionTitle icon={EMAIL_ASSETS.iconShop}>
                  Your store
                </SectionTitle>
                <table
                  role="presentation"
                  cellPadding={0}
                  cellSpacing={0}
                  style={{ marginTop: 14 }}
                >
                  <tbody>
                    <tr>
                      <td
                        width={52}
                        data-skip-in-text
                        style={{ paddingRight: 12 }}
                      >
                        {store.logo ? (
                          <Img
                            src={store.logo}
                            width={52}
                            height={52}
                            alt=""
                            style={{ borderRadius: 12, objectFit: 'cover' }}
                          />
                        ) : (
                          <div
                            style={{
                              backgroundColor: c.orangeTint,
                              borderRadius: 12,
                              color: c.orange,
                              fontSize: 22,
                              fontWeight: 700,
                              height: 52,
                              lineHeight: '52px',
                              textAlign: 'center',
                              width: 52,
                            }}
                          >
                            {store.name.trim().charAt(0).toUpperCase()}
                          </div>
                        )}
                      </td>
                      <td>
                        <Text
                          style={{
                            color: c.ink,
                            fontSize: 15,
                            fontWeight: 700,
                            lineHeight: '18px',
                            margin: '0 0 3px',
                          }}
                        >
                          {store.name}
                        </Text>
                        {store.campus && (
                          <Text
                            style={{
                              color: c.muted,
                              fontSize: 12,
                              lineHeight: '15px',
                              margin: 0,
                            }}
                          >
                            {store.campus}
                          </Text>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
                {store.description && (
                  <Text
                    style={{
                      backgroundColor: c.descBg,
                      borderRadius: 10,
                      color: c.body,
                      fontSize: 12,
                      lineHeight: '18px',
                      margin: '14px 0 0',
                      padding: '10px 12px',
                    }}
                  >
                    {store.description}
                  </Text>
                )}
              </Section>
            </Section>
          </Section>

          {/* Footer */}
          <Section style={{ padding: '16px 20px 40px', textAlign: 'center' }}>
            <Text
              style={{
                color: c.muted,
                fontSize: 11,
                lineHeight: '13px',
                margin: '0 0 8px',
              }}
            >
              © {new Date().getFullYear()} {brand.name}. All rights reserved.
            </Text>
            <Text
              style={{
                color: c.body,
                fontSize: 11,
                lineHeight: '13px',
                margin: 0,
              }}
            >
              <Link
                href={brand.privacyUrl}
                style={{ color: c.body, textDecoration: 'none' }}
              >
                Privacy Policy
              </Link>
              <span style={{ color: c.muted, padding: '0 8px' }}>·</span>
              <Link
                href={brand.termsUrl}
                style={{ color: c.body, textDecoration: 'none' }}
              >
                Terms
              </Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
};

SubscriptionSuccessEmail.PreviewProps = {
  firstName: null,
  plan: 'monthly',
  amount: 90000,
  store: {
    name: "Daniel's Plug",
    logo: null,
    campus: 'University of Lagos',
    description:
      'Fresh parfait, Zobo and small chops, made every morning. Order before 10am, pickup at Moremi gate from noon.',
  },
} satisfies SubscriptionSuccessEmailProps;

export default SubscriptionSuccessEmail;
