import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { normalizeEmail } from 'src/auth/normalize-email';

export class AdminSignInDto {
  @Transform(({ value }) => normalizeEmail(value))
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password!: string;
}

export class ChallengeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  challengeToken!: string;
}

export class VerifyTwoFactorDto extends ChallengeDto {
  @IsString()
  @Matches(/^[0-9]{6}$/, { message: 'code must be six digits' })
  code!: string;
}
