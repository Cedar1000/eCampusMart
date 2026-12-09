import { CodeEmail } from './CodeEmail';
import { NoticeEmail } from './NoticeEmail';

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
    eyebrow="Verify it's you"
    heading="Your verification code"
    intro="Enter this code in the EcampusMart app to continue."
    code={String(code)}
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
    eyebrow="Change of email"
    heading="Confirm your new email"
    intro="Enter this code in the EcampusMart app to make this your account's email address."
    code={String(code)}
    expiresIn={`${minutes} minutes`}
    notYou="If you didn't ask to change your email, ignore this email. Your account keeps its current address."
  />
);

export const pinResetCodeEmail = (firstName: Name, code: string) => (
  <CodeEmail
    firstName={firstName}
    eyebrow="Wallet security"
    heading="Reset your transaction PIN"
    intro="Enter this code in the EcampusMart app to set a new transaction PIN."
    code={code}
    expiresIn="10 minutes"
    notYou="If you didn't ask to reset your PIN, ignore this email and consider changing your password. Your current PIN still works."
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
