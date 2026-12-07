import { Transform, Type } from 'class-transformer';

import {
  Max,
  Min,
  IsUUID,
  Length,
  Matches,
  IsNumber,
  IsString,
} from 'class-validator';

export class TransferWalletDto {
  @IsUUID()
  recipientId: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  // The amount is converted from naira to kobo before validation
  @Min(10_000, { message: 'Minimum transfer amount is ₦100' })
  @Max(1_000_000_000, { message: 'Maximum transfer amount is ₦10,000,000' })
  @Transform(({ value }) => Math.round(Number(value) * 100))
  amount: number;

  @IsString()
  @Matches(/^\d{4,4}$/)
  @Length(4, 4, { message: 'PIN must be exactly 4 digits' })
  pin: string;
}
