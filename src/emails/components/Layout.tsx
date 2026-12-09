import {
  Body,
  Column,
  Container,
  Head,
  Html,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from '@react-email/components';
import type { ReactNode } from 'react';

import { brand, theme } from '../theme';

const { colors } = theme;

// The site's logo: an orange tile with a white arrow, then "Ecampus" with
// "Mart" in orange. HTML only, so it shows even when images are blocked
export const Wordmark = ({ size = 22 }: { size?: number }) => (
  <table role="presentation" cellPadding={0} cellSpacing={0}>
    <tbody>
      <tr>
        <td
          data-skip-in-text
          style={{
            width: size + 12,
            height: size + 12,
            backgroundColor: colors.orange,
            borderRadius: theme.radius.tile,
            color: colors.white,
            fontSize: size,
            fontWeight: 800,
            lineHeight: `${size + 12}px`,
            textAlign: 'center',
          }}
        >
          →
        </td>
        <td style={{ width: 9 }} />
        <td
          style={{
            color: colors.ink,
            fontFamily: theme.font,
            fontSize: size,
            fontWeight: 800,
            letterSpacing: '-0.8px',
          }}
        >
          Ecampus<span style={{ color: colors.orange }}>Mart</span>
        </td>
      </tr>
    </tbody>
  </table>
);

export interface LayoutProps {
  // The line email apps show next to the subject
  preview: string;
  children: ReactNode;
}

export const Layout = ({ preview, children }: LayoutProps) => (
  <Html lang="en">
    <Head>
      <meta name="color-scheme" content="light" />
      <meta name="supported-color-schemes" content="light" />
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Geist:wght@400;600;800&family=Geist+Mono:wght@600&display=swap"
      />
    </Head>
    <Preview>{preview}</Preview>
    <Body
      style={{
        backgroundColor: colors.page,
        fontFamily: theme.font,
        color: colors.ink,
        margin: 0,
        padding: '24px 0',
      }}
    >
      <Container style={{ width: '100%', maxWidth: theme.width }}>
        <Section
          style={{
            backgroundColor: colors.wash,
            borderRadius: `${theme.radius.card} ${theme.radius.card} 0 0`,
            padding: '24px 32px',
          }}
        >
          <Wordmark />
        </Section>

        <Section
          style={{
            backgroundColor: colors.white,
            borderRadius: `0 0 ${theme.radius.card} ${theme.radius.card}`,
            padding: '32px',
          }}
        >
          {children}
        </Section>

        <Section style={{ padding: '24px 32px 8px' }}>
          <Row>
            <Column>
              <Text
                style={{
                  color: colors.muted,
                  fontSize: 12,
                  lineHeight: '18px',
                  margin: 0,
                }}
              >
                {brand.footerLinks.join(' · ')}
              </Text>
              <Text
                style={{
                  color: colors.muted,
                  fontSize: 12,
                  lineHeight: '18px',
                  margin: '8px 0 0',
                }}
              >
                You're getting this because you have an {brand.name} account.{' '}
                <Link href={brand.site} style={{ color: colors.orangeDeep }}>
                  {brand.name}
                </Link>{' '}
                · © {new Date().getFullYear()} {brand.name}. All rights
                reserved.
              </Text>
            </Column>
          </Row>
        </Section>
      </Container>
    </Body>
  </Html>
);

// Shared pieces, styled like the site
export const styles = {
  eyebrow: {
    color: colors.orangeDeep,
    fontSize: 11,
    fontWeight: 800,
    letterSpacing: '0.6px',
    lineHeight: '15px',
    margin: '0 0 8px',
    textTransform: 'uppercase' as const,
  },
  heading: {
    color: colors.ink,
    fontSize: 26,
    fontWeight: 800,
    letterSpacing: '-0.8px',
    lineHeight: '30px',
    margin: '0 0 16px',
  },
  paragraph: {
    color: colors.ink,
    fontSize: 15,
    lineHeight: '24px',
    margin: '0 0 14px',
  },
  small: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: '20px',
    margin: '16px 0 0',
  },
  button: {
    backgroundColor: colors.orange,
    borderRadius: theme.radius.pill,
    color: colors.white,
    display: 'inline-block',
    fontSize: 14,
    fontWeight: 700,
    lineHeight: '46px',
    padding: '0 23px',
    textDecoration: 'none',
  },
};
