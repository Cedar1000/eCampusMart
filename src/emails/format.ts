// Money and dates as the emails show them. Amounts are in kobo

// 2500000 -> { naira: "₦25,000", kobo: ".00" }, for a big amount with
// smaller kobo beside it
export const splitNaira = (kobo: number) => {
  const whole = Math.floor(kobo / 100);

  return {
    naira: `₦${whole.toLocaleString('en-NG')}`,
    kobo: `.${String(Math.abs(kobo % 100)).padStart(2, '0')}`,
  };
};

// 3845000 -> "₦38,450.00"
export const nairaWithKobo = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

// 2500000 -> "₦25,000", 2500050 -> "₦25,000.50"
export const nairaShort = (kobo: number) =>
  kobo % 100 === 0
    ? `₦${(kobo / 100).toLocaleString('en-NG')}`
    : nairaWithKobo(kobo);

// "Oct 13, 2026 · 4:08 PM", in Nigerian time
export const lagosDateTime = (date: Date) => {
  const zone = { timeZone: 'Africa/Lagos' } as const;
  const day = date.toLocaleDateString('en-US', {
    ...zone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const time = date.toLocaleTimeString('en-US', {
    ...zone,
    hour: 'numeric',
    minute: '2-digit',
  });

  return `${day} · ${time}`;
};

// Paystack's channel for a payment, as people say it
const CHANNELS: Record<string, string> = {
  card: 'Card',
  bank: 'Bank account',
  bank_transfer: 'Bank transfer',
  ussd: 'USSD',
  mobile_money: 'Mobile money',
  qr: 'QR code',
  apple_pay: 'Apple Pay',
  eft: 'EFT',
  dedicated_nuban: 'Bank transfer',
};

export const paymentMethodLabel = (channel?: string | null) =>
  (channel && CHANNELS[channel]) || 'Paystack';
