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
  ValidateIf,
} from 'class-validator';
import { ValidListingMedia } from 'src/common/listing-media/listing-media';
import {
  DeliveryDurationUnit,
  IsDeliveryDuration,
} from 'src/common/delivery-duration/delivery-duration';
import { ProductCondition } from '../enums/product-condition.enum';

import { Transform } from 'class-transformer';
import { ProductImage } from '../entities/product-image.entity';

export class CreateProductDto {
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (value as string).toLowerCase())
  name?: string;

  @IsNotEmpty()
  @IsString()
  description?: string;

  @IsNotEmpty()
  @IsString()
  categoryId?: string;

  @IsNotEmpty()
  @IsNumber()
  price?: number;

  @IsOptional()
  @IsNumber()
  quantity?: number;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsBoolean()
  isStoreProduct?: boolean;

  // Defaults to true
  @IsOptional()
  @IsBoolean()
  isNegotiable?: boolean;

  @IsOptional()
  @IsString()
  storeCategoryId?: string;

  @IsOptional()
  @IsEnum(ProductCondition)
  condition?: ProductCondition;

  // Store products inherit the store's delivery duration instead
  @ValidateIf((dto: CreateProductDto) => !dto.storeId)
  @Validate(IsDeliveryDuration)
  deliveryDuration?: number;

  @ValidateIf((dto: CreateProductDto) => !dto.storeId)
  @IsEnum(DeliveryDurationUnit)
  deliveryDurationUnit?: DeliveryDurationUnit;

  @IsNotEmpty()
  @IsArray()
  // Photos and videos; see src/common/listing-media
  @Validate(ValidListingMedia)
  images?: ProductImage[];
}
