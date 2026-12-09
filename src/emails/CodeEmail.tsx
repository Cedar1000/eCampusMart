import { Heading, Section, Text } from '@react-email/components';

import { Layout, styles } from './components/Layout';
import { theme } from './theme';

export interface CodeEmailProps {
  firstName?: string | null;
  eyebrow: string; // e.g. "Verify your email"
  heading: string;
  intro: string;
  code: string;
  // e.g. "10 minutes"
  expiresIn: string;
  // What to do if they didn't ask for this
  notYou?: string;
}

// A one-time code: sign-up and password reset, confirming a new email, and
// resetting the transaction PIN
export const CodeEmail = ({
  firstName,
  eyebrow,
  heading,
  intro,
  code,
  expiresIn,
  notYou = "If you didn't ask for this, you can ignore this email. Nobody can use the code without access to your inbox.",
}: CodeEmailProps) => (
  <Layout preview={`${code} is your ${heading.toLowerCase()} code`}>
    <Text style={styles.eyebrow}>{eyebrow}</Text>
    <Heading as="h1" style={styles.heading}>
      {heading}
    </Heading>
    <Text style={styles.paragraph}>Hi {firstName || 'there'},</Text>
    <Text style={styles.paragraph}>{intro}</Text>

    <Section
      style={{
        backgroundColor: theme.colors.cream,
        border: `1px solid ${theme.colors.line}`,
        borderRadius: theme.radius.card,
        margin: '8px 0 12px',
        padding: '22px 16px',
        textAlign: 'center',
      }}
    >
      <Text
        style={{
          color: theme.colors.ink,
          fontFamily: theme.mono,
          fontSize: 34,
          fontWeight: 600,
          letterSpacing: '8px',
          lineHeight: '40px',
          margin: 0,
        }}
      >
        {code}
      </Text>
    </Section>

    <Text style={{ ...styles.paragraph, color: theme.colors.muted }}>
      This code expires in {expiresIn}. Don't share it with anyone, not even
      someone who says they're from EcampusMart.
    </Text>
    <Text style={styles.small}>{notYou}</Text>
  </Layout>
);

CodeEmail.PreviewProps = {
  firstName: 'Ada',
  eyebrow: 'Verify your email',
  heading: 'Your verification code',
  intro: 'Enter this code in the EcampusMart app to verify your email.',
  code: '482913',
  expiresIn: '2 hours',
} satisfies CodeEmailProps;

export default CodeEmail;
