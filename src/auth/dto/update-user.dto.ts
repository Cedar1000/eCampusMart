import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateIf,
} from 'class-validator';

export class UpdateUserDto {
  @IsUUID()
  @IsOptional()
  campusId?: string;

  @IsString()
  @IsOptional()
  phoneNumber?: string;

  @IsString()
  @IsOptional()
  bio?: string;

  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @ValidateIf((payload: UpdateUserDto) => payload.phoneNumber !== undefined)
  @IsString()
  @IsNotEmpty()
  countryCode?: string;

  @IsString()
  @IsOptional()
  photo?: string;

  @IsString()
  @IsOptional()
  photoKey?: string;

  // The user's transaction PIN: needed to move to a different campus, which
  // also moves all their listings. Not saved
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}$/, { message: 'PIN must contain exactly 4 digits' })
  pin?: string;
}
