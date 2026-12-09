import { Button, Heading, Section, Text } from '@react-email/components';

import { Layout, styles } from './components/Layout';
import { theme } from './theme';

export interface NoticeEmailProps {
  firstName?: string | null;
  eyebrow: string; // e.g. "Subscription"
  heading: string;
  // One paragraph each
  paragraphs: string[];
  // A button, e.g. { label: 'Open the app', href: … }
  action?: { label: string; href: string };
  // Something the reader must act on, shown in a highlighted box
  warning?: string;
}

// An account or store update: email changed, free plan started and its
// reminders, and every subscription notice
export const NoticeEmail = ({
  firstName,
  eyebrow,
  heading,
  paragraphs,
  action,
  warning,
}: NoticeEmailProps) => (
  <Layout preview={paragraphs[0] ?? heading}>
    <Text style={styles.eyebrow}>{eyebrow}</Text>
    <Heading as="h1" style={styles.heading}>
      {heading}
    </Heading>
    <Text style={styles.paragraph}>Hi {firstName || 'there'},</Text>
    {paragraphs.map((paragraph) => (
      <Text key={paragraph} style={styles.paragraph}>
        {paragraph}
      </Text>
    ))}

    {warning && (
      <Section
        style={{
          backgroundColor: theme.colors.cream,
          border: `1px solid ${theme.colors.line}`,
          borderLeft: `4px solid ${theme.colors.orange}`,
          borderRadius: '12px',
          margin: '8px 0 14px',
          padding: '14px 16px',
        }}
      >
        <Text style={{ ...styles.paragraph, fontWeight: 600, margin: 0 }}>
          {warning}
        </Text>
      </Section>
    )}

    {action && (
      <Section style={{ margin: '12px 0 4px' }}>
        <Button href={action.href} style={styles.button}>
          {action.label}
        </Button>
      </Section>
    )}
  </Layout>
);

NoticeEmail.PreviewProps = {
  firstName: 'Ada',
  eyebrow: 'Free plan',
  heading: 'Your free plan ends tomorrow',
  paragraphs: [
    'Your free plan for Ada Cuts ends on 12 December 2026.',
    'Subscribe to a plan in the app before then to keep your services on Explore.',
  ],
} satisfies NoticeEmailProps;

export default NoticeEmail;
