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

import { EMAIL_ASSETS, emailAssetSrc, type EmailAsset } from '../assets';
import { nairaWithKobo } from '../format';
import { brand } from '../theme';

// The pieces of the order emails (placed, cancelled), from the Figma design
// "Order Placed" (ECM file, node 1:24624)
export const orderColors = {
  pageTop: '#f7fcff',
  pageMid: '#fffefa',
  ink: '#111827',
  title: '#1a1a25',
  body: '#6b7280',
  muted: '#999999',
  help: '#555555',
  orange: '#f19026',
  tint: '#fef3e2',
  tintWarm: '#feede2',
  rowWarm: '#fffaf2',
  greenBg: '#e8f8f1',
  greenDeep: '#16a34a',
  green: '#22c55e',
  redBg: '#fff5f5',
  redDeep: '#e53935',
  red: '#ef4444',
  border: '#f0f0f0',
  divider: '#f5f5f5',
  footer: '#bbbbbb',
  footerLink: '#aaaaaa',
  dot: '#756657',
  white: '#ffffff',
};
const c = orderColors;

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

// The page: logo, a white card with the hero on top, then the footer
export const OrderShell = ({
  preview,
  hero,
  children,
}: {
  preview: string;
  hero: EmailAsset;
  children: ReactNode;
}) => (
  <Html lang="en">
    <Head>
      <meta name="color-scheme" content="light" />
      <meta name="supported-color-schemes" content="light" />
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap"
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
            <Img
              src={emailAssetSrc(hero)}
              width="100%"
              alt=""
              style={{
                borderRadius: '28px 28px 0 0',
                display: 'block',
                height: 'auto',
                maxWidth: '100%',
              }}
            />
            <Section style={{ padding: 24 }}>{children}</Section>
          </Section>
        </Section>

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

// A pill with a coloured dot, e.g. "ORDER PLACED"
export const StatusBadge = ({
  tone,
  children,
}: {
  tone: 'green' | 'red';
  children: ReactNode;
}) => {
  const [bg, text, dot] =
    tone === 'green'
      ? [c.greenBg, c.greenDeep, c.green]
      : [c.redBg, c.redDeep, c.red];

  return (
    <table
      role="presentation"
      cellPadding={0}
      cellSpacing={0}
      style={{ backgroundColor: bg, borderRadius: 20 }}
    >
      <tbody>
        <tr>
          <td
            style={{
              color: text,
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.8px',
              lineHeight: '13px',
              padding: '6px 12px',
              textTransform: 'uppercase',
            }}
          >
            <span
              data-skip-in-text
              style={{
                backgroundColor: dot,
                borderRadius: 4,
                display: 'inline-block',
                height: 8,
                marginRight: 6,
                verticalAlign: 'middle',
                width: 8,
              }}
            />
            {children}
          </td>
        </tr>
      </tbody>
    </table>
  );
};

// An order code like "ORD-AB12-CD", kept on one line
export const OrderCode = ({ code }: { code: string }) => (
  <span style={{ whiteSpace: 'nowrap' }}>{code}</span>
);

export const OrderHeading = ({ children }: { children: ReactNode }) => (
  <Text
    style={{
      color: c.ink,
      fontSize: 22,
      fontWeight: 700,
      lineHeight: '27px',
      margin: '20px 0 10px',
    }}
  >
    {children}
  </Text>
);

export const OrderIntro = ({ children }: { children: ReactNode }) => (
  <Text
    style={{
      color: c.body,
      fontSize: 13,
      lineHeight: '22px',
      margin: '0 0 20px',
    }}
  >
    {children}
  </Text>
);

export interface OrderedProduct {
  name: string;
  // The product's cover photo
  image?: string | null;
}

// The product's photo, name and quantity, and what the order costs
export const ProductCard = ({
  product,
  quantity,
  amount,
}: {
  product: OrderedProduct;
  quantity: number;
  // Kobo, for the whole order
  amount: number;
}) => (
  <table
    role="presentation"
    cellPadding={0}
    cellSpacing={0}
    width="100%"
    style={{ backgroundColor: c.rowWarm, borderRadius: 12 }}
  >
    <tbody>
      <tr>
        <td
          width={56}
          data-skip-in-text
          style={{ padding: '12px 12px 12px 14px' }}
        >
          {product.image ? (
            <Img
              src={product.image}
              width={56}
              height={56}
              alt=""
              style={{ borderRadius: 10, objectFit: 'cover' }}
            />
          ) : (
            <div
              style={{
                backgroundColor: c.tint,
                borderRadius: 10,
                height: 56,
                lineHeight: 0,
                textAlign: 'center',
                width: 56,
              }}
            >
              <Img
                src={emailAssetSrc(EMAIL_ASSETS.iconBag)}
                width={24}
                height={24}
                alt=""
                style={{ display: 'inline-block', marginTop: 16 }}
              />
            </div>
          )}
        </td>
        <td style={{ padding: '12px 0' }}>
          <Text
            style={{
              color: c.title,
              fontSize: 14,
              fontWeight: 700,
              lineHeight: '18px',
              margin: '0 0 3px',
            }}
          >
            {product.name}
          </Text>
          <Text
            style={{
              color: c.muted,
              fontSize: 12,
              lineHeight: '15px',
              margin: 0,
            }}
          >
            Quantity: {quantity}
          </Text>
        </td>
        <td
          style={{
            color: c.orange,
            fontSize: 16,
            fontWeight: 700,
            lineHeight: '20px',
            padding: '12px 14px 12px 8px',
            textAlign: 'right',
            whiteSpace: 'nowrap',
          }}
        >
          {nairaWithKobo(amount)}
        </td>
      </tr>
    </tbody>
  </table>
);

// The orange pill button with an arrow
export const OrderButton = ({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) => (
  <Section style={{ padding: '20px 0' }}>
    <Link
      href={href}
      style={{
        backgroundColor: c.orange,
        borderRadius: 26,
        color: c.white,
        display: 'block',
        fontSize: 15,
        fontWeight: 700,
        lineHeight: '52px',
        textAlign: 'center',
        textDecoration: 'none',
      }}
    >
      {children}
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
);

// A row in a bordered list: a tinted icon tile, a title and a line of text
export const InfoRow = ({
  icon,
  title,
  text,
  warm = false,
  divider = false,
}: {
  icon: EmailAsset;
  title: string;
  text: string;
  warm?: boolean;
  divider?: boolean;
}) => (
  <tr>
    <td
      style={{
        backgroundColor: warm ? c.rowWarm : undefined,
        borderTop: divider ? `1px solid ${c.divider}` : undefined,
        padding: 16,
      }}
    >
      <table role="presentation" cellPadding={0} cellSpacing={0} width="100%">
        <tbody>
          <tr>
            <td width={40} data-skip-in-text style={{ paddingRight: 14 }}>
              <div
                style={{
                  backgroundColor: warm ? c.tintWarm : c.tint,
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
                  color: c.title,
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
          </tr>
        </tbody>
      </table>
    </td>
  </tr>
);

// The bordered box the InfoRows go in
export const InfoList = ({ children }: { children: ReactNode }) => (
  <table
    role="presentation"
    cellPadding={0}
    cellSpacing={0}
    width="100%"
    style={{
      border: `1px solid ${c.border}`,
      borderCollapse: 'separate',
      borderRadius: 16,
      overflow: 'hidden',
    }}
  >
    <tbody>{children}</tbody>
  </table>
);

export const HelpBox = () => (
  <table
    role="presentation"
    cellPadding={0}
    cellSpacing={0}
    width="100%"
    style={{
      border: `1px solid ${c.border}`,
      borderCollapse: 'separate',
      borderRadius: 16,
      marginTop: 20,
    }}
  >
    <tbody>
      <tr>
        <td
          width={24}
          data-skip-in-text
          style={{ padding: '20px 14px 20px 20px', verticalAlign: 'top' }}
        >
          <Img
            src={emailAssetSrc(EMAIL_ASSETS.iconHelp)}
            width={24}
            height={24}
            alt=""
          />
        </td>
        <td style={{ padding: '20px 20px 20px 0', verticalAlign: 'top' }}>
          <Text
            style={{
              color: c.title,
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
              color: c.help,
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
      </tr>
    </tbody>
  </table>
);
