export type KycStatus = 'unverified' | 'verified' | 'in_review' | 'declined';

// What the user object and POST /kyc/nin return as `kyc`
export interface KycSummary {
  status: KycStatus;
  ninLastDigits: string | null;
  verifiedAt: Date | null;
}

export const toKycSummary = (
  row?: {
    kycStatus?: string | null;
    ninLastDigits?: string | null;
    kycVerifiedAt?: Date | null;
  } | null,
): KycSummary => ({
  status: (row?.kycStatus as KycStatus) || 'unverified',
  ninLastDigits: row?.ninLastDigits ?? null,
  verifiedAt: row?.kycVerifiedAt ?? null,
});

// The user's KYC columns. None of them is ever sent as is
export const KYC_USER_FIELDS = [
  'kycStatus',
  'ninEncrypted',
  'ninHash',
  'ninLastDigits',
  'kycRequestId',
  'kycVerifiedAt',
] as const;

export const DIDIT_URL =
  'https://verification.didit.me/v3/database-validation/';

// NIMC can take most of a minute; the app waits 70 s
export const DIDIT_TIMEOUT_MS = 65_000;

// Counted checks a user gets in 24 hours. Checks that never reached NIMC
// don't count
export const KYC_DAILY_LIMIT = 3;

// A check younger than this with no answer yet is still running
export const KYC_IN_FLIGHT_MS = 90_000;

// Sandbox only (DIDIT_MODE=sandbox): answered without calling Didit. With
// the live key these are ordinary NINs and go to Didit like any other
export const SANDBOX_TEST_NINS: Record<
  string,
  'declined' | 'in_review' | 'unavailable'
> = {
  '00000000001': 'declined',
  '00000000002': 'in_review',
  '00000000003': 'unavailable',
};

export const KYC_MESSAGES = {
  unavailable: "Couldn't reach NIMC. Try again in a few minutes.",
  // The server is missing KYC_ENCRYPTION_KEY: not NIMC's fault, so it says so
  notConfigured:
    "NIN checks aren't set up on this server yet. Try again later.",
  alreadyVerified: 'Your identity is already verified.',
  inReview:
    'Your NIN check is in review. We will let you know when it is done.',
  running: 'Your NIN check is still running. Give it a minute.',
  ninTaken: 'This NIN is already verified on another account.',
  limit: "You've used your 3 NIN checks for today. Try again in 24 hours.",
  rejectedInput:
    "NIMC couldn't read these details. Check your NIN and date of birth.",
  withdrawals: 'Verify your identity with your NIN before withdrawing.',
} as const;
