// For specs: jest.mock('utils/sendEmail', () => jest.requireActual('src/emails/send-email.mock'))
// sendEmail is a mock to assert on, and sendTemplate renders the real template
// into it, so specs can check the email's text without sending anything
import { toPlainText } from '@react-email/render';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// @react-email/render's render() loads react-dom with a dynamic import(),
// which Jest can't run without --experimental-vm-modules. This renders the
// same markup synchronously; the server uses the real render()
export const renderForTest = (email: ReactElement) => {
  const html = `<!DOCTYPE html>${renderToStaticMarkup(email)}`;
  return { html, text: toPlainText(html) };
};

const sendEmail = jest.fn();

export const sendTemplate = (
  to: string,
  subject: string,
  email: ReactElement,
): unknown => sendEmail({ to, subject, ...renderForTest(email) });

export default sendEmail;
