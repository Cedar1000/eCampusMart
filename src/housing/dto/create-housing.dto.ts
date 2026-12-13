import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Validate,
} from 'class-validator';
import { ValidListingMedia } from 'src/common/listing-media/listing-media';
import { HousingImage } from '../entities/housing-image.entity';
import { HouseType } from '../enums/house-type.enum';
import { PricePeriod } from '../enums/price-period.enum';
import { HousingStatus } from '../enums/housing-status.enum';

export class CreateHousingDto {
  @IsNotEmpty()
  @IsString()
  title: string;

  @IsNotEmpty()
  @IsEnum(HouseType)
  houseType: HouseType;

  @IsOptional()
  @IsEnum(HousingStatus)
  status?: HousingStatus;

  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsString()
  whoCanRent?: string;

  @IsNotEmpty()
  @IsString()
  description: string;

  @IsOptional()
  @IsBoolean()
  isNegotiable?: boolean;

  @IsNotEmpty()
  @IsNumber()
  price: number;

  @IsNotEmpty()
  @IsEnum(PricePeriod)
  pricePeriod: PricePeriod;

  @IsNotEmpty()
  @IsArray()
  // Photos and videos; see src/common/listing-media
  @Validate(ValidListingMedia)
  images: HousingImage[];
}
