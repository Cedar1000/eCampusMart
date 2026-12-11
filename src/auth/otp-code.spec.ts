import {
  generateRandomNumber,
  toOtpString,
} from 'utils/generate-random-number';
import * as crypto from 'crypto';

jest.mock('crypto', (): typeof import('crypto') => {
  const actual = jest.requireActual<typeof import('crypto')>('crypto');
  return { ...actual, randomInt: jest.fn(actual.randomInt) as never };
});

describe('generateRandomNumber', () => {
  it('keeps leading zeros', () => {
    (crypto.randomInt as unknown as jest.Mock).mockReturnValueOnce(42137);
    expect(generateRandomNumber(6)).toBe('042137');
    (crypto.randomInt as unknown as jest.Mock).mockReturnValueOnce(7);
    expect(generateRandomNumber(6)).toBe('000007');
  });

  it('always gives exactly 6 digits', () => {
    for (let i = 0; i < 20_000; i++) {
      expect(generateRandomNumber(6)).toMatch(/^\d{6}$/);
    }
  });
});

describe('toOtpString', () => {
  it('matches a code however it arrives or is stored', () => {
    expect(toOtpString(42137)).toBe('042137');
    expect(toOtpString('042137')).toBe('042137');
    expect(toOtpString(' 123456 ')).toBe('123456');
    expect(toOtpString(null)).toBe('');
  });
});
