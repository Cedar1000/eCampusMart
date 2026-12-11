import { randomInt } from 'crypto';

// A numeric code of exactly `noOfDigits` digits, e.g. "042137". Kept as text:
// as a number, a code starting with 0 would lose it and show as 5 digits
export const generateRandomNumber = (noOfDigits: number): string =>
  randomInt(0, 10 ** noOfDigits)
    .toString()
    .padStart(noOfDigits, '0');

// A code as the user sees it, whether it arrives or is stored as a number
// (42137) or as text ("042137")
export const toOtpString = (
  code: string | number | null | undefined,
  noOfDigits = 6,
) =>
  code === null || code === undefined
    ? ''
    : String(code).trim().padStart(noOfDigits, '0');
