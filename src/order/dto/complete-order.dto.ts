import { IsJWT, Matches, ValidateIf } from 'class-validator';

import { HANDOVER_CODE_PATTERN } from '../handover-code';

// The buyer sends the token in the seller's QR; the seller sends the buyer's
// 6-digit handover code. If both are sent, the token is used
export class CompleteOrderDto {
  @ValidateIf(
    ({ token, code }: CompleteOrderDto) =>
      token !== undefined || code === undefined,
  )
  @IsJWT({ message: 'Send a valid handover QR token or a 6-digit code' })
  token?: string;

  // A string, so it keeps any zeros at the start
  @ValidateIf(({ code }: CompleteOrderDto) => code !== undefined)
  @Matches(HANDOVER_CODE_PATTERN, {
    message: 'code must be a string of 6 digits',
  })
  code?: string;
}
