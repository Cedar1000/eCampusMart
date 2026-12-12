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
import { lagosDateTime, nairaShort, nairaWithKobo, splitNaira } from './format';
import { brand } from './theme';

// The receipt for a wallet top-up, from the Figma design "Wallet Funding
// Succesful" (ECM file, node 1:24431)
const c = {
  pageTop: '#f7fcff',
  pageMid: '#fffefa',
  ink: '#111827',
  amount: '#1a1a26',
  body: '#6b7280',
  muted: '#9ca3af',
  kobo: '#9e9694',
  orange: '#f19026',
  cream: '#fffbf5',
  creamLine: '#f3d9b0',
  tint: '#fef3e2',
  greenBg: '#e8f8f1',
  greenDeep: '#16a34a',
  green: '#22c55e',
  divider: '#f3f4f6',
  dark: '#1a1a2e',
  darkTile: '#2d2d44',
  deltaBg: '#16532a',
  white: '#ffffff',
};

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

const Dot = ({ color }: { color: string }) => (
  <span
    data-skip-in-text
    style={{
      backgroundColor: color,
      borderRadius: 4,
      display: 'inline-block',
      height: 8,
      marginRight: 6,
      verticalAlign: 'middle',
      width: 8,
    }}
  />
);

const DetailRow = ({
  label,
  divider,
  children,
}: {
  label: string;
  divider: boolean;
  children: ReactNode;
}) => (
  <tr>
    <td
      style={{
        borderTop: divider ? `1px solid ${c.divider}` : undefined,
        color: c.body,
        fontSize: 13,
        lineHeight: '16px',
        padding: '14px 0',
      }}
    >
      {label}
    </td>
    <td
      style={{
        borderTop: divider ? `1px solid ${c.divider}` : undefined,
        color: c.ink,
        fontSize: 13,
        fontWeight: 600,
        lineHeight: '16px',
        padding: '14px 0',
        textAlign: 'right',
      }}
    >
      {children}
    </td>
  </tr>
);

export interface WalletFundedEmailProps {
  firstName?: string | null;
  // Kobo
  amount: number;
  // Kobo, after the top-up
  balance: number;
  reference: string;
  // e.g. "Bank transfer"
  method: string;
  paidAt: Date;
}

export const WalletFundedEmail = ({
  firstName,
  amount,
  balance,
  reference,
  method,
  paidAt,
}: WalletFundedEmailProps) => {
  const credited = splitNaira(amount);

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
      <Preview>{`${nairaShort(amount)} was added to your ${brand.name} wallet`}</Preview>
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
              <Img
                src={emailAssetSrc(EMAIL_ASSETS.walletHero)}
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
                {/* Status badge */}
                <table
                  role="presentation"
                  cellPadding={0}
                  cellSpacing={0}
                  style={{ backgroundColor: c.greenBg, borderRadius: 20 }}
                >
                  <tbody>
                    <tr>
                      <td
                        style={{
                          color: c.greenDeep,
                          fontSize: 11,
                          fontWeight: 700,
                          letterSpacing: '0.8px',
                          lineHeight: '13px',
                          padding: '6px 12px',
                          textTransform: 'uppercase',
                        }}
                      >
                        <Dot color={c.green} />
                        Payment successful
                      </td>
                    </tr>
                  </tbody>
                </table>

                <Text
                  style={{
                    color: c.ink,
                    fontSize: 22,
                    fontWeight: 700,
                    lineHeight: '27px',
                    margin: '20px 0 10px',
                  }}
                >
                  Your wallet has been funded
                </Text>
                <Text
                  style={{
                    color: c.body,
                    fontSize: 13,
                    lineHeight: '22px',
                    margin: '0 0 20px',
                  }}
                >
                  Hi {firstName || 'there'}, we've received your payment and
                  credited your {brand.name} wallet. You can start spending
                  right away.
                </Text>

                {/* Amount */}
                <Section
                  style={{
                    backgroundColor: c.cream,
                    border: `1px solid ${c.creamLine}`,
                    borderRadius: 12,
                    padding: 20,
                    textAlign: 'center',
                  }}
                >
                  <Text
                    style={{
                      color: c.orange,
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: '1px',
                      lineHeight: '13px',
                      margin: '0 0 6px',
                      textTransform: 'uppercase',
                    }}
                  >
                    Amount credited
                  </Text>
                  <Text
                    style={{
                      color: c.amount,
                      fontSize: 36,
                      fontWeight: 700,
                      lineHeight: '44px',
                      margin: '0 0 6px',
                    }}
                  >
                    {credited.naira}
                    <span
                      style={{ color: c.kobo, fontSize: 20, fontWeight: 400 }}
                    >
                      {credited.kobo}
                    </span>
                  </Text>
                  <Text
                    style={{
                      color: c.muted,
                      fontSize: 12,
                      lineHeight: '15px',
                      margin: 0,
                    }}
                  >
                    Added to your wallet instantly
                  </Text>
                </Section>

                {/* Details */}
                <table
                  role="presentation"
                  cellPadding={0}
                  cellSpacing={0}
                  width="100%"
                  style={{ margin: '8px 0 20px' }}
                >
                  <tbody>
                    <DetailRow label="Payment method" divider={false}>
                      {method}
                    </DetailRow>
                    <DetailRow label="Reference" divider>
                      {reference}
                    </DetailRow>
                    <DetailRow label="Date & time" divider>
                      {lagosDateTime(paidAt)}
                    </DetailRow>
                    <DetailRow label="Status" divider>
                      <span style={{ color: c.green }}>
                        <Dot color={c.green} />
                        Successful
                      </span>
                    </DetailRow>
                  </tbody>
                </table>

                {/* New balance */}
                <table
                  role="presentation"
                  cellPadding={0}
                  cellSpacing={0}
                  width="100%"
                  style={{ backgroundColor: c.dark, borderRadius: 12 }}
                >
                  <tbody>
                    <tr>
                      <td
                        width={44}
                        data-skip-in-text
                        style={{ padding: '16px 12px 16px 16px' }}
                      >
                        <div
                          style={{
                            backgroundColor: c.darkTile,
                            borderRadius: 10,
                            height: 44,
                            lineHeight: 0,
                            textAlign: 'center',
                            width: 44,
                          }}
                        >
                          <Img
                            src={emailAssetSrc(EMAIL_ASSETS.iconWallet)}
                            width={24}
                            height={24}
                            alt=""
                            style={{ display: 'inline-block', marginTop: 10 }}
                          />
                        </div>
                      </td>
                      <td style={{ padding: '16px 0' }}>
                        <Text
                          style={{
                            color: c.muted,
                            fontSize: 11,
                            lineHeight: '13px',
                            margin: '0 0 2px',
                          }}
                        >
                          New wallet balance
                        </Text>
                        <Text
                          style={{
                            color: c.white,
                            fontSize: 20,
                            fontWeight: 700,
                            lineHeight: '24px',
                            margin: 0,
                          }}
                        >
                          {nairaWithKobo(balance)}
                        </Text>
                      </td>
                      <td
                        style={{
                          padding: '16px 16px 16px 8px',
                          textAlign: 'right',
                        }}
                      >
                        <span
                          style={{
                            backgroundColor: c.deltaBg,
                            borderRadius: 20,
                            color: c.green,
                            display: 'inline-block',
                            fontSize: 12,
                            fontWeight: 600,
                            lineHeight: '15px',
                            padding: '6px 10px',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          +{nairaShort(amount)}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>

                {/* Button */}
                <Section style={{ padding: '20px 0' }}>
                  <Link
                    href={brand.site}
                    style={{
                      backgroundColor: c.orange,
                      borderRadius: 50,
                      color: c.white,
                      display: 'block',
                      fontSize: 15,
                      fontWeight: 700,
                      lineHeight: '56px',
                      textAlign: 'center',
                      textDecoration: 'none',
                    }}
                  >
                    View my wallet
                    <span
                      data-skip-in-text
                      style={{
                        backgroundColor: 'rgba(255, 255, 255, 0.15)',
                        borderRadius: 12,
                        display: 'inline-block',
                        height: 24,
                        lineHeight: 0,
                        marginLeft: 10,
                        textAlign: 'center',
                        verticalAlign: 'middle',
                        width: 24,
                      }}
                    >
                      <Img
                        src={emailAssetSrc(EMAIL_ASSETS.iconArrowSm)}
                        width={12}
                        height={12}
                        alt=""
                        style={{ display: 'inline-block', marginTop: 6 }}
                      />
                    </span>
                  </Link>
                </Section>

                {/* Security notice */}
                <table
                  role="presentation"
                  cellPadding={0}
                  cellSpacing={0}
                  width="100%"
                  style={{
                    backgroundColor: c.cream,
                    border: `1px solid ${c.creamLine}`,
                    borderCollapse: 'separate',
                    borderRadius: 12,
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
                            backgroundColor: c.tint,
                            borderRadius: 18,
                            height: 36,
                            lineHeight: 0,
                            textAlign: 'center',
                            width: 36,
                          }}
                        >
                          <Img
                            src={emailAssetSrc(EMAIL_ASSETS.iconShieldAlert)}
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
                            fontSize: 13,
                            fontWeight: 700,
                            lineHeight: '16px',
                            margin: '0 0 6px',
                          }}
                        >
                          Didn't make this transaction?
                        </Text>
                        <Text
                          style={{
                            color: c.body,
                            fontSize: 12,
                            lineHeight: '15px',
                            margin: 0,
                          }}
                        >
                          If you don't recognise this funding, contact us right
                          away at{' '}
                          <Link
                            href={`mailto:${brand.support}`}
                            style={{
                              color: c.orange,
                              fontWeight: 600,
                              textDecoration: 'none',
                            }}
                          >
                            {brand.support}
                          </Link>{' '}
                          so we can secure your account.
                        </Text>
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
                color: c.muted,
                fontSize: 11,
                lineHeight: '13px',
                margin: '0 0 10px',
              }}
            >
              © {new Date().getFullYear()} {brand.name}. All rights reserved.
            </Text>
            <Text
              style={{
                color: c.muted,
                fontSize: 11,
                lineHeight: '13px',
                margin: 0,
              }}
            >
              <Link
                href={brand.privacyUrl}
                style={{ color: c.muted, textDecoration: 'none' }}
              >
                Privacy Policy
              </Link>
              <span style={{ color: '#d1d5db', padding: '0 12px' }}>•</span>
              <Link
                href={brand.termsUrl}
                style={{ color: c.muted, textDecoration: 'none' }}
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

WalletFundedEmail.PreviewProps = {
  firstName: null,
  amount: 2500000,
  balance: 3845000,
  reference: 'ECM-48291-7730',
  method: 'Bank transfer',
  paidAt: new Date('2026-10-13T15:08:00Z'),
} satisfies WalletFundedEmailProps;

export default WalletFundedEmail;
