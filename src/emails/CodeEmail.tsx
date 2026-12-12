import {
  Body,
  Container,
  Head,
  Html,
  Img,
  Preview,
  Section,
  Text,
} from '@react-email/components';

import { EMAIL_ASSETS, emailAssetSrc } from './assets';
import { brand } from './theme';

// The one-time code email, from the Figma design "Email Verification Email"
// (ECM file, node 1:24389)
const c = {
  pageTop: '#f7fcff',
  pageMid: '#fffefa',
  ink: '#1a1a25',
  intro: '#6e6558',
  hint: '#8a8177',
  body: '#454545',
  footer: '#969696',
  digitBg: '#fff7f2',
  digit: '#f19026',
  divider: '#edeceb',
  white: '#ffffff',
};

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

export interface CodeEmailProps {
  firstName?: string | null;
  heading: string; // e.g. "Verify your email"
  // After "Hi Ada, ", e.g. "use the one-time code below to verify …"
  intro: string;
  code: string;
  // After "Enter this code in the EcampusMart app to ", e.g. "complete your verification"
  action: string;
  // e.g. "10 minutes"
  expiresIn: string;
  // Under "Didn't request this?"
  notYou?: string;
}

const DigitBoxes = ({ code }: { code: string }) => (
  <table
    role="presentation"
    cellPadding={0}
    cellSpacing={0}
    width="100%"
    data-skip-in-text
    style={{ maxWidth: 336, margin: '0 auto' }}
  >
    <tbody>
      <tr>
        {code.split('').map((digit, i) => (
          <td key={i} style={{ padding: '0 4px' }}>
            <div
              style={{
                backgroundColor: c.digitBg,
                borderRadius: 12,
                color: c.digit,
                fontFamily: font,
                fontSize: 28,
                fontWeight: 700,
                height: 56,
                lineHeight: '56px',
                textAlign: 'center',
              }}
            >
              {digit}
            </div>
          </td>
        ))}
      </tr>
    </tbody>
  </table>
);

// A 24px icon beside a block of text
const IconRow = ({
  icon,
  gap,
  align = 'middle',
  children,
}: {
  icon: string;
  gap: number;
  align?: 'middle' | 'top';
  children: React.ReactNode;
}) => (
  <table role="presentation" cellPadding={0} cellSpacing={0} width="100%">
    <tbody>
      <tr>
        <td
          width={24}
          data-skip-in-text
          style={{ verticalAlign: align, paddingRight: gap }}
        >
          <Img src={icon} width={24} height={24} alt="" />
        </td>
        <td style={{ verticalAlign: align }}>{children}</td>
      </tr>
    </tbody>
  </table>
);

// A one-time code: sign-up and password reset, confirming a new email, and
// resetting the transaction PIN
export const CodeEmail = ({
  firstName,
  heading,
  intro,
  code,
  action,
  expiresIn,
  notYou = "For your security, do not share this code with anyone. If you didn't request this, you can safely ignore this email.",
}: CodeEmailProps) => (
  <Html lang="en">
    <Head>
      <meta name="color-scheme" content="light" />
      <meta name="supported-color-schemes" content="light" />
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700&display=swap"
      />
    </Head>
    <Preview>{`${code} is your ${brand.name} code`}</Preview>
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
        <Section style={{ padding: '40px 24px 24px' }}>
          <Img
            src={emailAssetSrc(EMAIL_ASSETS.logo)}
            width={182}
            height={53}
            alt={brand.name}
          />
        </Section>

        <Section style={{ padding: '0 24px' }}>
          <Section
            style={{
              backgroundColor: c.white,
              border: '1px solid #f3f1ee',
              borderRadius: 20,
              boxShadow: '0 2px 12px rgba(0, 0, 0, 0.06)',
            }}
          >
            <Section style={{ padding: '28px 24px 24px' }}>
              <Text
                style={{
                  color: c.ink,
                  fontSize: 26,
                  fontWeight: 500,
                  lineHeight: '32px',
                  margin: '0 0 10px',
                }}
              >
                {heading}
              </Text>
              <Text
                style={{
                  color: c.intro,
                  fontSize: 15,
                  lineHeight: '22px',
                  margin: 0,
                }}
              >
                Hi {firstName || 'there'}, {intro}
              </Text>
            </Section>

            <Section style={{ padding: '0 16px 24px' }}>
              <DigitBoxes code={code} />
              {/* The code in one piece, for the plain-text version and screen readers */}
              <div
                style={{
                  display: 'none',
                  maxHeight: 0,
                  overflow: 'hidden',
                }}
              >
                Your code: {code}
              </div>
              <Section style={{ padding: '16px 8px 0' }}>
                <IconRow icon={emailAssetSrc(EMAIL_ASSETS.iconCode)} gap={8}>
                  <Text
                    style={{
                      color: c.hint,
                      fontSize: 13,
                      lineHeight: '16px',
                      margin: 0,
                    }}
                  >
                    Enter this code in the {brand.name} app to {action}. It
                    expires in {expiresIn}.
                  </Text>
                </IconRow>
              </Section>
            </Section>

            <Section style={{ padding: '0 24px' }}>
              <div style={{ borderTop: `1px solid ${c.divider}`, height: 0 }} />
            </Section>

            <Section style={{ padding: '20px 24px 28px' }}>
              <IconRow
                icon={emailAssetSrc(EMAIL_ASSETS.iconShield)}
                gap={12}
                align="top"
              >
                <Text
                  style={{
                    color: c.ink,
                    fontSize: 13,
                    fontWeight: 700,
                    lineHeight: '16px',
                    margin: '0 0 4px',
                  }}
                >
                  Didn't request this?
                </Text>
                <Text
                  style={{
                    color: c.body,
                    fontSize: 13,
                    lineHeight: '20px',
                    margin: 0,
                  }}
                >
                  {notYou}
                </Text>
              </IconRow>
            </Section>
          </Section>
        </Section>

        <Section style={{ padding: '24px 24px 40px' }}>
          <Text
            style={{
              color: c.footer,
              fontSize: 12,
              lineHeight: '15px',
              margin: 0,
              textAlign: 'center',
            }}
          >
            © {new Date().getFullYear()} {brand.name}. All rights reserved.
          </Text>
        </Section>
      </Container>
    </Body>
  </Html>
);

CodeEmail.PreviewProps = {
  firstName: null,
  heading: 'Verify your email',
  intro:
    'use the one-time code below to verify your email address and secure your EcampusMart account.',
  code: '482191',
  action: 'complete your verification',
  expiresIn: '2 hours',
} satisfies CodeEmailProps;

export default CodeEmail;
