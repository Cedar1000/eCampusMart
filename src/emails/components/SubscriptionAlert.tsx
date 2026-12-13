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

import { EMAIL_ASSETS, type EmailAsset, emailAssetSrc } from '../assets';
import { brand } from '../theme';
import { HeroImage } from './HeroImage';

// The layout of the Figma design "Issue with subscription" (ECM file, node
// 1:24599), shared by the renewal issue and subscription cancelled emails
const c = {
  pageTop: '#f7fcff',
  pageMid: '#fffefa',
  ink: '#1a1a1a',
  body: '#555555',
  note: '#666666',
  red: '#e53935',
  redBg: '#fff5f5',
  redLine: '#ffcccc',
  cardBg: '#fffaf5',
  cardLine: '#ffe0b2',
  iconBg: '#fff3e0',
  footer: '#aaaaaa',
  footerLink: '#888888',
  white: '#ffffff',
};

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

export interface AlertCard {
  icon: EmailAsset;
  title: string;
  text: ReactNode;
}

interface SubscriptionAlertProps {
  preview: string;
  hero: EmailAsset;
  badge: string;
  heading: string;
  // The paragraph under the heading
  children: ReactNode;
  cards: AlertCard[];
}

const Card = ({ icon, title, text }: AlertCard) => (
  <table
    role="presentation"
    cellPadding={0}
    cellSpacing={0}
    width="100%"
    style={{
      backgroundColor: c.cardBg,
      border: `1px solid ${c.cardLine}`,
      borderCollapse: 'separate',
      borderRadius: 12,
      marginTop: 12,
    }}
  >
    <tbody>
      <tr>
        <td
          width={36}
          data-skip-in-text
          style={{
            padding: '16px 12px 16px 16px',
            verticalAlign: 'top',
          }}
        >
          <div
            style={{
              backgroundColor: c.iconBg,
              borderRadius: 18,
              height: 36,
              lineHeight: 0,
              textAlign: 'center',
              width: 36,
            }}
          >
            <Img
              src={emailAssetSrc(icon)}
              width={24}
              height={24}
              alt=""
              style={{ display: 'inline-block', marginTop: 6 }}
            />
          </div>
        </td>
        <td
          style={{
            padding: '16px 16px 16px 0',
            verticalAlign: 'top',
          }}
        >
          <Text
            style={{
              color: c.ink,
              fontSize: 14,
              fontWeight: 700,
              lineHeight: '17px',
              margin: '0 0 4px',
            }}
          >
            {title}
          </Text>
          <Text
            style={{
              color: c.note,
              fontSize: 13,
              lineHeight: '19px',
              margin: 0,
            }}
          >
            {text}
          </Text>
        </td>
      </tr>
    </tbody>
  </table>
);

export const SubscriptionAlert = ({
  preview,
  hero,
  badge,
  heading,
  children,
  cards,
}: SubscriptionAlertProps) => (
  <Html lang="en">
    <Head>
      <meta name="color-scheme" content="light" />
      <meta name="supported-color-schemes" content="light" />
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap"
      />
    </Head>
    <Preview>{preview}</Preview>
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
        <Section style={{ padding: '36px 32px 18px' }}>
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
              borderRadius: 28,
              boxShadow: '0 4px 18px rgba(0, 0, 0, 0.06)',
            }}
          >
            <HeroImage asset={hero} radius={28} />

            <Section style={{ padding: 24, paddingTop: 28, paddingBottom: 28 }}>
              {/* Badge */}
              <table
                role="presentation"
                cellPadding={0}
                cellSpacing={0}
                style={{
                  backgroundColor: c.redBg,
                  border: `1px solid ${c.redLine}`,
                  borderRadius: 20,
                }}
              >
                <tbody>
                  <tr>
                    <td
                      data-skip-in-text
                      style={{ lineHeight: 0, padding: '6px 6px 6px 12px' }}
                    >
                      <Img
                        src={emailAssetSrc(EMAIL_ASSETS.iconWarning)}
                        width={24}
                        height={24}
                        alt=""
                      />
                    </td>
                    <td
                      style={{
                        color: c.red,
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: '0.8px',
                        lineHeight: '13px',
                        padding: '6px 12px 6px 0',
                        textTransform: 'uppercase',
                      }}
                    >
                      {badge}
                    </td>
                  </tr>
                </tbody>
              </table>

              <Text
                style={{
                  color: c.ink,
                  fontSize: 22,
                  fontWeight: 700,
                  lineHeight: '28px',
                  margin: '18px 0',
                }}
              >
                {heading}
              </Text>
              <Text
                style={{
                  color: c.body,
                  fontSize: 16,
                  lineHeight: '24px',
                  margin: '0 0 6px',
                }}
              >
                {children}
              </Text>

              {cards.map((card) => (
                <Card key={card.title} {...card} />
              ))}
            </Section>
          </Section>
        </Section>

        {/* Footer */}
        <Section style={{ padding: '20px 20px 40px', textAlign: 'center' }}>
          <Text
            style={{
              color: c.footer,
              fontSize: 12,
              lineHeight: '15px',
              margin: '0 0 8px',
            }}
          >
            © {new Date().getFullYear()} {brand.name}. All rights reserved.
          </Text>
          <Text
            style={{
              color: c.footerLink,
              fontSize: 12,
              lineHeight: '15px',
              margin: 0,
            }}
          >
            <Link
              href={brand.privacyUrl}
              style={{ color: c.footerLink, textDecoration: 'none' }}
            >
              Privacy Policy
            </Link>
            <span style={{ color: c.footer, padding: '0 8px' }}>·</span>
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
