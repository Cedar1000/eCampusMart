import { CodeEmail } from './CodeEmail';
import { NoticeEmail } from './NoticeEmail';
import { WelcomeEmail } from './WelcomeEmail';
import {
  OrderCancelledEmail,
  type OrderCancelledEmailProps,
} from './OrderCancelledEmail';
import {
  OrderPlacedEmail,
  type OrderPlacedEmailProps,
} from './OrderPlacedEmail';
import {
  RenewalIssueEmail,
  type RenewalIssueEmailProps,
} from './RenewalIssueEmail';
import {
  SubscriptionCancelledEmail,
  type SubscriptionCancelledEmailProps,
} from './SubscriptionCancelledEmail';
import {
  SubscriptionSuccessEmail,
  type SubscriptionSuccessEmailProps,
} from './SubscriptionSuccessEmail';
import {
  WalletFundedEmail,
  type WalletFundedEmailProps,
} from './WalletFundedEmail';

// One builder per email the backend sends, so services (plain .ts files) can
// send a template with sendTemplate(to, subject, builder(...))

type Name = string | null | undefined;

// Sign-up verification and password reset share this code
export const verificationCodeEmail = (
  firstName: Name,
  code: string | number,
  expiresIn: string,
) => (
  <CodeEmail
    firstName={firstName}
    heading="Verify your email"
    intro="use the one-time code below to verify your email address and secure your EcampusMart account."
    code={String(code)}
    action="complete your verification"
    expiresIn={expiresIn}
  />
);

export const emailChangeCodeEmail = (
  firstName: Name,
  code: string | number,
  minutes: number,
) => (
  <CodeEmail
    firstName={firstName}
    heading="Confirm your new email"
    intro="use the one-time code below to make this the email address on your EcampusMart account."
    code={String(code)}
    action="finish changing your email"
    expiresIn={`${minutes} minutes`}
    notYou="For your security, do not share this code with anyone. If you didn't ask to change your email, ignore this email. Your account keeps its current address."
  />
);

// Once, when an account's email is first verified
export const welcomeEmail = (firstName: Name) => (
  <WelcomeEmail firstName={firstName} />
);

// The receipt for a successful wallet top-up
export const walletFundedEmail = (props: WalletFundedEmailProps) => (
  <WalletFundedEmail {...props} />
);

// A paid subscription or a renewal
export const subscriptionSuccessEmail = (
  props: SubscriptionSuccessEmailProps,
) => <SubscriptionSuccessEmail {...props} />;

// A renewal charge that failed
export const renewalIssueEmail = (props: RenewalIssueEmailProps) => (
  <RenewalIssueEmail {...props} />
);

// Paystack cancelled the subscription after its renewal retries failed
export const subscriptionCancelledEmail = (
  props: SubscriptionCancelledEmailProps,
) => <SubscriptionCancelledEmail {...props} />;

// The buyer's confirmation of a new order
export const orderPlacedEmail = (props: OrderPlacedEmailProps) => (
  <OrderPlacedEmail {...props} />
);

// Tells the buyer an order was cancelled, by them or the seller
export const orderCancelledEmail = (props: OrderCancelledEmailProps) => (
  <OrderCancelledEmail {...props} />
);

export const pinResetCodeEmail = (firstName: Name, code: string) => (
  <CodeEmail
    firstName={firstName}
    heading="Reset your transaction PIN"
    intro="use the one-time code below to set a new transaction PIN for your EcampusMart wallet."
    code={code}
    action="set your new PIN"
    expiresIn="10 minutes"
    notYou="For your security, do not share this code with anyone. If you didn't ask to reset your PIN, ignore this email and consider changing your password. Your current PIN still works."
  />
);

export const emailChangedEmail = (firstName: Name, newEmail: string) => (
  <NoticeEmail
    firstName={firstName}
    eyebrow="Account security"
    heading="Your email was changed"
    paragraphs={[
      `The email address on your EcampusMart account was changed to ${newEmail}. You'll sign in with it from now on.`,
    ]}
    warning="If you didn't make this change, contact EcampusMart support straight away."
  />
);

// An invite to the admin back office, with the link to set a password
export const staffInviteEmail = ({
  name,
  role,
  link,
  expiresInDays,
}: {
  name: string;
  role: string;
  link: string;
  expiresInDays: number;
}) => (
  <NoticeEmail
    firstName={name.split(' ')[0]}
    eyebrow="Admin back office"
    heading="You've been invited to EcampusMart admin"
    paragraphs={[
      `You've been given a ${role} account on the EcampusMart admin back office.`,
      'Set a password with the button below. When you first sign in, you will set up two-factor sign-in with an authenticator app.',
    ]}
    action={{ label: 'Set your password', href: link }}
    warning={`This link works once and expires in ${expiresInDays} days. If you weren't expecting it, ignore this email.`}
  />
);

// Store notices: the free plan, its reminders and subscription updates. Each
// sender already writes the subject and message
export const storeNoticeEmail = ({
  firstName,
  eyebrow,
  heading,
  message,
}: {
  firstName: Name;
  eyebrow: 'Free plan' | 'Subscription';
  heading: string;
  message: string | string[];
}) => (
  <NoticeEmail
    firstName={firstName}
    eyebrow={eyebrow}
    heading={heading}
    paragraphs={Array.isArray(message) ? message : [message]}
  />
);
