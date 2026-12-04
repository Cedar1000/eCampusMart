import { Entity } from 'typeorm';
import { Transform } from 'class-transformer';

import { normalizeEmail } from '../normalize-email';

import {
  IsEmail,
  IsString,
  IsNotEmpty,
  IsUUID,
  IsOptional,
} from 'class-validator';

@Entity()
export class SignUpDto {
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @IsString()
  @IsNotEmpty()
  lastName: string;

  @IsNotEmpty()
  @IsEmail()
  @Transform(({ value }: { value: unknown }) => normalizeEmail(value))
  email: string;

  @IsUUID()
  @IsOptional()
  campusId: string;

  @IsString()
  @IsNotEmpty()
  phoneNumber: string;

  @IsString()
  @IsNotEmpty()
  countryCode: string;
}
