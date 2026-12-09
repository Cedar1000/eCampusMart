import * as nodemailer from 'nodemailer';
import { render } from '@react-email/render';
import type { ReactElement } from 'react';

import EmailOptions from 'interfaces/email.interface';

const sendEmail = async (options: EmailOptions) => {
  // 1) Create Transporter
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    secure: true,
    port: 465,

    auth: {
      user: process.env.SMTP_EMAIL,
      pass: process.env.SMTP_PASSWORD,
    },

    tls: { ciphers: 'SSLv3' },
  });

  // 2) Define Options
  const mailOptions = {
    from: `"EcampusMart" <${process.env.SMTP_EMAIL}>`,
    to: options.to,
    subject: options.subject,
    text: options.text,
    html: options.html ?? undefined,
  };

  // 3) Send Email
  await transporter.sendMail(mailOptions);
};

// Sends one of the React Email templates in src/emails, as HTML with a plain
// text version for email apps that don't show HTML
export const sendTemplate = async (
  to: string,
  subject: string,
  email: ReactElement,
) =>
  sendEmail({
    to,
    subject,
    html: await render(email),
    text: await render(email, { plainText: true }),
  });

export default sendEmail;
