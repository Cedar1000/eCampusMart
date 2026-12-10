import {
  Matches,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  Validate,
} from 'class-validator';

export const MIN_KYC_AGE = 13;

// A real calendar date, not in the future, for someone at least 13
export const isValidKycDob = (value: unknown, today = new Date()) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));

  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d ||
    y < 1900
  ) {
    return false;
  }

  const cutoff = new Date(
    Date.UTC(
      today.getUTCFullYear() - MIN_KYC_AGE,
      today.getUTCMonth(),
      today.getUTCDate(),
    ),
  );

  return date.getTime() <= cutoff.getTime();
};

@ValidatorConstraint({ name: 'kycDob' })
class KycDobConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return isValidKycDob(value);
  }

  defaultMessage(args: ValidationArguments) {
    return `${args.property} must be a real date (YYYY-MM-DD) and you must be at least ${MIN_KYC_AGE}`;
  }
}

export class VerifyNinDto {
  @Matches(/^\d{11}$/, { message: 'nin must be 11 digits' })
  nin: string;

  @Validate(KycDobConstraint)
  dateOfBirth: string;
}
