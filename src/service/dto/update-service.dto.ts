import {
  IsEnum,
  IsUUID,
  IsArray,
  IsNumber,
  IsString,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  Validate,
} from 'class-validator';
import { ValidListingMedia } from 'src/common/listing-media/listing-media';

import { PriceUnit } from '../enums/price.enum';
import { ServiceStatus } from '../enums/service-status.enum';

import { ServiceImage } from '../entities/service-image.entity';

export class UpdateServiceDto {
  @IsNotEmpty()
  @IsString()
  title?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsOptional()
  @IsString()
  location?: string;

  @IsOptional()
  @IsBoolean()
  isNegotiable?: boolean;

  @IsOptional()
  @IsString()
  description?: string;

  @IsNotEmpty()
  @IsNumber()
  price?: number;

  @IsNotEmpty()
  @IsEnum(PriceUnit)
  priceUnit?: PriceUnit;

  @IsOptional()
  @IsEnum(ServiceStatus)
  status?: ServiceStatus;

  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsNotEmpty()
  @IsArray()
  // Photos and videos; see src/common/listing-media
  @Validate(ValidListingMedia)
  images?: ServiceImage[];
}
